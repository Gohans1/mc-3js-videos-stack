import type { Draw } from "film/scene";
import * as THREE from "three";

import { engine } from "../../app/core/engine";
import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { setOpenFilmTimeline, withOpenFilm } from "../../app/openfilm/render";
import { releaseSceneDraw } from "../../app/picture/release-scene";
import {
  buildFinal,
  disposeFinal,
  precompileFirstFrame,
  prewarmShotShader,
  render,
} from "../../app/picture/render";
import { exportStill } from "../../app/picture/still";
import { setPlaying, shuttleOn, togglePlay } from "../../app/playback/transport";
import { prepareSceneTargets } from "../../app/sound/scene-spatial";

declare global {
  interface Window {
    __wave11BuildScene?: (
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

const flushTicks = () =>
  new Promise<void>((resolve) => {
    setTimeout(() => setTimeout(resolve, 15), 15);
  });

const setupHost = () => {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 48;
  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = 64;
  finalCanvas.height = 48;
  finalCanvas.hidden = true;
  const shutter = document.createElement("canvas");
  shutter.width = 64;
  shutter.height = 48;
  shutter.hidden = true;
  const audio = document.createElement("audio");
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
  S.film = "wave11";
  S.t = 0;
  S.playing = false;
  S.shuttle = 0;
  S.scrubbing = false;
  S.dragging = null;
  S.clipExporting = false;
  S.dirty = false;
  S.finalAt = -1;
  setFilmSource({
    DURATION: 6,
    SHOTS: [{ t: 0, name: "s0" }],
    SHOTS_OUT: [{ t: 0, name: "s0" }],
    applyEdit() {},
  });
  set({
    final: false,
    filmView: "m",
    free: false,
    loading: "",
    ready: true,
    error: null,
    status: "",
    muted: true,
    compareVideoMode: false,
    liveMode: "full",
    inOut: null,
  });
  return { host, canvas, finalCanvas, shutter, audio };
};

const makeSolidDraw = (
  targetCanvas: HTMLCanvasElement,
  w: number,
  h: number,
  colorAt: (t: number) => number,
) => {
  const renderer = new THREE.WebGLRenderer({ canvas: targetCanvas, preserveDrawingBuffer: true });
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100);
  const free = {
    on: false,
    fov: 50,
    p: new THREE.Vector3(0, 1, 5),
    l: new THREE.Vector3(0, 1, 0),
  };
  const gl = renderer.getContext();
  const paint = (t: number) => {
    renderer.setClearColor(colorAt(t), 1);
    renderer.clear();
    renderer.render(scene, camera);
  };
  const draw = Object.assign(paint, {
    renderFrame: async (t: number) => {
      paint(t);
    },
    dispose: () => {},
    tools: { scene, camera, renderer, free, look: new THREE.Vector3() },
  }) as unknown as Draw;
  return { draw, renderer, gl };
};

Object.assign(window, {
  async testPrecompileFirstFrameSerializedWithRender() {
    const { host, canvas } = setupHost();
    const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    renderer.setSize(64, 48, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 64 / 48, 0.1, 100);
    const inputBuffer = new THREE.WebGLRenderTarget(32, 32);
    const events: string[] = [];
    let composerRenderCount = 0;
    let firstCompileTargetMatched = false;
    let secondRenderTargetNull = false;

    const composer = {
      inputBuffer,
      render: () => {
        composerRenderCount++;
        events.push(`composer:${composerRenderCount}`);
      },
    };
    const free = {
      on: false,
      fov: 50,
      p: new THREE.Vector3(0, 1, 5),
      l: new THREE.Vector3(0, 1, 0),
    };

    let renderGate: ReturnType<typeof deferred> | null = null;
    let compileGate: ReturnType<typeof deferred> | null = null;
    let compileCalls = 0;
    const compiled: string[][] = [];
    const shown = Object.assign(new THREE.Mesh(), { name: "shown" });
    const elsewhere = new THREE.Group().add(Object.assign(new THREE.Mesh(), { name: "hidden set" }));
    elsewhere.visible = false;
    scene.add(shown, elsewhere);

    (renderer as unknown as { compileAsync: (s: THREE.Object3D) => Promise<void> }).compileAsync =
      async (objects) => {
        const names: string[] = [];
        objects.traverse((object) => void ((object as THREE.Mesh).isMesh && names.push(object.name)));
        compiled.push(names);
        compileCalls++;
        const n = compileCalls;
        events.push(`compile-start:${n}`);
        if (n === 1) firstCompileTargetMatched = renderer.getRenderTarget() === inputBuffer;
        if (compileGate) await compileGate.promise;
        events.push(`compile-end:${n}`);
      };

    const drawFn = Object.assign(
      () => {
        composer.render();
      },
      {
        renderFrame: async (t: number) => {
          events.push(`frame-start:${t}`);
          if (renderGate) {
            const g = renderGate;
            renderGate = null;
            await g.promise;
          }
          if (t === 0.5) secondRenderTargetNull = renderer.getRenderTarget() === null;
          composer.render();
          events.push(`frame-end:${t}`);
        },
        dispose: () => {},
        tools: { scene, camera, renderer, composer, free, look: new THREE.Vector3() },
      },
    ) as unknown as Draw;

    S.render = drawFn;
    S.tools = drawFn.tools;

    try {
      const gate1 = deferred();
      renderGate = gate1;
      const visibleRender1 = render(0);
      await flushTicks();

      const precompile1 = precompileFirstFrame(0);
      await flushTicks();
      const eventsBeforeGate1 = [...events];
      const composerBeforeGate1 = composerRenderCount;

      gate1.resolve();
      await Promise.all([visibleRender1, precompile1]);
      const composerAfterPhaseA = composerRenderCount;

      const gate2 = deferred();
      compileGate = gate2;
      const precompile2 = precompileFirstFrame(0.25);
      await flushTicks();

      const visibleRender2 = render(0.5);
      await flushTicks();
      const eventsDuringCompile2 = [...events];

      gate2.resolve();
      compileGate = null;
      await Promise.all([precompile2, visibleRender2]);

      const result = {
        compiled,
        eventsBeforeGate1,
        composerBeforeGate1,
        composerAfterPhaseA,
        firstCompileTargetMatched,
        eventsDuringCompile2,
        finalEvents: [...events],
        composerAfterPhaseB: composerRenderCount,
        secondRenderTargetNull,
        finalTargetNull: renderer.getRenderTarget() === null,
      };
      await prewarmShotShader(1);
      return result;
    } finally {
      inputBuffer.dispose();
      releaseSceneDraw(drawFn, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testStillExportIsolatedFromDrawFinalAndDisposeFinal() {
    const { host, canvas } = setupHost();
    const preview = makeSolidDraw(canvas, 64, 48, () => 0x112233);
    S.render = preview.draw;
    S.tools = preview.draw.tools;
    S.t = 1;

    let builtFinal: ReturnType<typeof makeSolidDraw> | null = null;
    window.__wave11BuildScene = (targetCanvas) => {
      builtFinal = makeSolidDraw(targetCanvas, 64, 48, (t) => (t === 1 ? 0xff00ff : 0x00ff00));
      return builtFinal.draw;
    };

    let savedBlob: Blob | null = null;
    const origPicker = window.showSaveFilePicker;
    window.showSaveFilePicker = async () =>
      ({
        name: "still.png",
        createWritable: async () => ({
          write: async (b: Blob) => {
            savedBlob = b;
          },
          close: async () => {},
        }),
      }) as unknown as FileSystemFileHandle;

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    let toBlobCanvas: HTMLCanvasElement | null = null;
    let toBlobCanvasIsFinal = true;
    let toBlobSize: [number, number] = [0, 0];
    let liveFinalAtToBlob: HTMLCanvasElement | null = null;
    const captureToBlobTarget = (target: HTMLCanvasElement) => {
      toBlobCanvas = target;
      liveFinalAtToBlob = S.el.final;
      toBlobCanvasIsFinal = target === S.el.final;
      toBlobSize = [target.width, target.height];
      disposeFinal();
    };

    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      captureToBlobTarget(this);
      return origToBlob.call(this, callback, type, quality);
    };

    try {
      set({ final: true });
      await buildFinal();
      await exportStill();

      const blob = savedBlob as Blob | null;
      let decodedSize: [number, number] = [0, 0];
      let centerPixel: number[] = [];
      if (blob) {
        const bitmap = await createImageBitmap(blob);
        decodedSize = [bitmap.width, bitmap.height];
        const probe = document.createElement("canvas");
        probe.width = bitmap.width;
        probe.height = bitmap.height;
        const pctx = probe.getContext("2d")!;
        pctx.drawImage(bitmap, 0, 0);
        centerPixel = [...pctx.getImageData(32, 24, 1, 1).data];
        bitmap.close();
        probe.width = 0;
        probe.height = 0;
      }

      const snap = toBlobCanvas as HTMLCanvasElement | null;
      const oldFinal = liveFinalAtToBlob as HTMLCanvasElement | null;
      const built = builtFinal as ReturnType<typeof makeSolidDraw> | null;
      return {
        toBlobCanvasIsFinal,
        toBlobSize,
        decodedSize,
        centerPixel,
        snapshotFreed: Boolean(snap && snap.width === 0 && snap.height === 0),
        oldFinalShrunk: Boolean(oldFinal && oldFinal.width === 1 && oldFinal.height === 1),
        oldFinalContextLost: Boolean(built?.gl.isContextLost()),
      };
    } finally {
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      window.showSaveFilePicker = origPicker;
      window.__wave11BuildScene = undefined;
      disposeFinal();
      releaseSceneDraw(preview.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testFailedBuildAudioSceneLosesWebGLContext() {
    const { host } = setupHost();
    const origBuildAudioScene = engine.buildAudioScene;
    const records: { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext | null }[] = [];

    engine.buildAudioScene = async (canvas) => {
      canvas.width = 64;
      canvas.height = 48;
      const gl = canvas.getContext("webgl2");
      records.push({ canvas, gl });
      throw new Error("spatial scene asset failed");
    };

    try {
      let requiredErr = "";
      try {
        await prepareSceneTargets([{ name: "hero", from: 0, to: 0.1 }]);
      } catch (err) {
        requiredErr = err instanceof Error ? err.message : String(err);
      }

      const fallbackResult = await prepareSceneTargets([
        { name: "hero", from: 0, to: 0.1, fallback: [1, 2, 3] },
      ]);

      return {
        requiredErr,
        requiredContextLost: Boolean(records[0]?.gl?.isContextLost()),
        requiredCanvasSize: [records[0]?.canvas.width ?? -1, records[0]?.canvas.height ?? -1],
        fallbackReturnedUndefined: fallbackResult === undefined,
        fallbackContextLost: Boolean(records[1]?.gl?.isContextLost()),
        fallbackCanvasSize: [records[1]?.canvas.width ?? -1, records[1]?.canvas.height ?? -1],
      };
    } finally {
      engine.buildAudioScene = origBuildAudioScene;
      host.remove();
    }
  },

  async testWithOpenFilmDisposalGuard() {
    const { host, canvas } = setupHost();
    const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
    renderer.setSize(64, 48, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 64 / 48, 0.1, 100);
    const free = {
      on: false,
      fov: 50,
      p: new THREE.Vector3(0, 1, 5),
      l: new THREE.Vector3(0, 1, 0),
    };

    const origFetch = window.fetch;
    let catalogFetches = 0;
    let catalogGate: ReturnType<typeof deferred<Response>> | null = null;
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/_openfilm/catalog")) {
        catalogFetches++;
        if (catalogGate) {
          const g = catalogGate;
          catalogGate = null;
          return g.promise;
        }
        return Promise.resolve(
          new Response(
            JSON.stringify([
              { id: "badge", cat: "overlay", render: "page", url: "about:blank", w: 64, h: 64 },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return origFetch(input, init);
    };

    const activeTimeline = {
      items: [{ id: "ov1", asset: "badge", from: 0, to: 2 }],
    };
    setOpenFilmTimeline(activeTimeline);

    const makeBaseDraw = (onFrame: () => Promise<void> | void) =>
      Object.assign(
        () => {
          void onFrame();
        },
        {
          renderFrame: async () => {
            await onFrame();
          },
          tools: { scene, camera, renderer, free, look: new THREE.Vector3() },
        },
      ) as unknown as Draw;

    try {
      const iframesBefore = document.querySelectorAll("iframe").length;

      let callsAfterDispose = 0;
      const wrappedA = withOpenFilm(
        makeBaseDraw(() => {
          callsAfterDispose++;
        }),
        activeTimeline,
        [],
        () => false,
      );
      wrappedA.disposeOpenFilm();
      await wrappedA.renderFrame(0.5);

      const drawGate = deferred();
      const wrappedB = withOpenFilm(
        makeBaseDraw(() => drawGate.promise),
        activeTimeline,
        [],
        () => false,
      );
      const pendingB = wrappedB.renderFrame(0.5);
      await flushTicks();
      wrappedB.disposeOpenFilm();
      drawGate.resolve();
      await pendingB;
      const catalogFetchesAfterB = catalogFetches;

      const gateC = deferred<Response>();
      catalogGate = gateC;
      const wrappedC = withOpenFilm(
        makeBaseDraw(() => {}),
        activeTimeline,
        [],
        () => false,
      );
      const pendingC = wrappedC.renderFrame(0.5);
      await flushTicks();
      const catalogFetchesDuringC = catalogFetches;
      wrappedC.disposeOpenFilm();
      gateC.resolve(
        new Response(
          JSON.stringify([
            { id: "badge", cat: "overlay", render: "page", url: "about:blank", w: 64, h: 64 },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      await pendingC;

      return {
        callsAfterDispose,
        catalogFetchesAfterB,
        catalogFetchesDuringC,
        leakedIframes: document.querySelectorAll("iframe").length - iframesBefore,
        inspectALen: wrappedA.inspectOpenFilm().length,
        inspectBLen: wrappedB.inspectOpenFilm().length,
        inspectCLen: wrappedC.inspectOpenFilm().length,
      };
    } finally {
      window.fetch = origFetch;
      setOpenFilmTimeline({ items: [] });
      renderer.dispose();
      renderer.forceContextLoss();
      host.remove();
    }
  },

  async testClipExportGatesPlaybackAndShuttle() {
    const { host, canvas, audio } = setupHost();
    const preview = makeSolidDraw(canvas, 64, 48, () => 0x000000);
    S.render = preview.draw;
    S.tools = preview.draw.tools;
    S.t = 1.25;

    let playCalls = 0;
    const origPlay = audio.play.bind(audio);
    audio.play = () => {
      playCalls++;
      return Promise.resolve();
    };

    try {
      S.clipExporting = true;
      setPlaying(true);
      const afterSetPlaying = { playing: S.playing, storePlaying: get().playing, shuttle: S.shuttle };

      togglePlay();
      const afterTogglePlay = { playing: S.playing, storePlaying: get().playing, shuttle: S.shuttle };

      shuttleOn(1);
      const afterShuttleFwd = { playing: S.playing, storePlaying: get().playing, shuttle: S.shuttle };

      shuttleOn(-1);
      const afterShuttleBack = { playing: S.playing, storePlaying: get().playing, shuttle: S.shuttle };

      S.clipExporting = false;
      setPlaying(true);
      const startedNormally = { playing: S.playing, storePlaying: get().playing };

      S.clipExporting = true;
      setPlaying(false);
      const pausedWhileExporting = { playing: S.playing, storePlaying: get().playing, shuttle: S.shuttle };

      return {
        afterSetPlaying,
        afterTogglePlay,
        afterShuttleFwd,
        afterShuttleBack,
        playCallsWhileBlocked: playCalls,
        startedNormally,
        pausedWhileExporting,
      };
    } finally {
      S.clipExporting = false;
      if (S.playing) setPlaying(false);
      audio.play = origPlay;
      releaseSceneDraw(preview.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },
});
