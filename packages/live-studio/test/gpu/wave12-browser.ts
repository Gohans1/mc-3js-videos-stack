import type { Draw } from "film/scene";
import * as THREE from "three";

import { CameraLabEngine } from "../../../camera-lab/src/engine/CameraLabEngine";
import { registerEngine } from "../../app/core/engine";
import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { startPageDrag } from "../../app/openfilm/onpicture";
import { openFilmDoc } from "../../app/openfilm/state";
import { captureFramePixels } from "../../app/picture/capture";
import { releaseSceneDraw } from "../../app/picture/release-scene";
import {
  buildFinal,
  disposeFinal,
  disposeShutterPreviews,
  render,
  renderExportFrame,
  renderFilmFrame,
} from "../../app/picture/render";
import { clearPinnedAngle, takeSnapshot } from "../../app/picture/snapshot";
import { getAudio } from "../../app/sound/clock";
import { readMeter, startMeter, stopMeter } from "../../app/sound/meter";

declare global {
  interface Window {
    __wave12BuildScene?: (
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

const decodeDataUrlCenter = (dataUrl: string) =>
  new Promise<{ width: number; height: number; center: number[] }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
      const out = { width: c.width, height: c.height, center: [px[0], px[1], px[2], px[3]] };
      c.width = 0;
      c.height = 0;
      resolve(out);
    };
    img.onerror = () => reject(new Error("failed to decode dataUrl"));
    img.src = dataUrl;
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
  S.film = "wave12";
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
    livePreviewMode: "full",
    previewResolution: "full",
    ratio: 16 / 9,
    inOut: null,
    pinnedAngles: [null, null, null, null],
    preview: { ...get().preview, motionBlur: false, clean: false, reduced: false },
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
  async testShutterLifecycleAndDeleteBeforeDispose() {
    const { host, canvas, shutter } = setupHost();
    setFilmSource({
      DURATION: 6,
      SHOTS: [{ t: 0, name: "s0", shutter: 0.5 }],
      SHOTS_OUT: [{ t: 0, name: "s0", shutter: 0.5 }],
      applyEdit() {},
    });
    const built = makeSolidDraw(canvas, 64, 48, () => 0x44cc88);
    S.render = built.draw;
    S.tools = built.draw.tools;
    S.t = 1;
    set({ preview: { ...get().preview, motionBlur: true, clean: false } });

    const origCreateProgram = WebGL2RenderingContext.prototype.createProgram;
    let createProgramCalls = 0;
    let failNextCreateProgram = false;
    WebGL2RenderingContext.prototype.createProgram = function (this: WebGL2RenderingContext) {
      createProgramCalls++;
      if (failNextCreateProgram) {
        failNextCreateProgram = false;
        throw new Error("simulated accumulator OOM");
      }
      return origCreateProgram.call(this);
    };

    try {
      await render(1);
      const hiddenAfterFirst = shutter.hidden;
      const pxFirst = Array.from(shutter.getContext("2d")!.getImageData(32, 24, 1, 1).data);
      const programsAfterFirst = createProgramCalls;

      disposeShutterPreviews(canvas);
      const hiddenAfterDispose = shutter.hidden;

      await render(1);
      const programsAfterRecreate = createProgramCalls;
      const pxAfterRecreate = Array.from(shutter.getContext("2d")!.getImageData(32, 24, 1, 1).data);

      canvas.width = 80;
      canvas.height = 60;
      failNextCreateProgram = true;
      let throwErr = "";
      try {
        await render(1);
      } catch (err) {
        throwErr = err instanceof Error ? err.message : String(err);
      }

      canvas.width = 64;
      canvas.height = 48;
      await render(1);
      const programsAfterRecovery = createProgramCalls;
      const hiddenAfterRecovery = shutter.hidden;
      const pxAfterRecovery = Array.from(shutter.getContext("2d")!.getImageData(32, 24, 1, 1).data);

      disposeShutterPreviews();
      const hiddenAfterPagehideDispose = shutter.hidden;

      return {
        hiddenAfterFirst,
        pxFirst,
        programsAfterFirst,
        hiddenAfterDispose,
        programsAfterRecreate,
        pxAfterRecreate,
        throwErr,
        programsAfterRecovery,
        hiddenAfterRecovery,
        pxAfterRecovery,
        hiddenAfterPagehideDispose,
      };
    } finally {
      WebGL2RenderingContext.prototype.createProgram = origCreateProgram;
      disposeShutterPreviews();
      releaseSceneDraw(built.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testCaptureAtSerializesPooledCanvas() {
    const { host, canvas } = setupHost();
    registerEngine({ renderFilmFrame, render });
    const built = makeSolidDraw(canvas, 160, 90, (t) => {
      if (t === 1) return 0xff00ff;
      if (t === 2) return 0x00ffff;
      return 0x111111;
    });

    const restoreEntered = deferred();
    const restoreGate = deferred();
    const origRenderFrame = built.draw.renderFrame!;
    let seenT1 = false;
    built.draw.renderFrame = async (t: number) => {
      if (t === 1) seenT1 = true;
      if (seenT1 && t === 0) {
        seenT1 = false;
        restoreEntered.resolve();
        await restoreGate.promise;
      }
      await origRenderFrame(t);
    };

    S.render = built.draw;
    S.tools = built.draw.tools;
    S.t = 0;

    try {
      const p1 = captureFramePixels(1, 160);
      await restoreEntered.promise;
      const p2 = captureFramePixels(2, 96);
      await flushTicks();
      restoreGate.resolve();

      const [r1, r2] = await Promise.all([p1, p2]);
      if (!r1 || !r2) throw new Error("expected both captures to succeed");

      const off1 = (Math.floor(r1.height / 2) * r1.width + Math.floor(r1.width / 2)) * 4;
      const off2 = (Math.floor(r2.height / 2) * r2.width + Math.floor(r2.width / 2)) * 4;
      const decoded1 = await decodeDataUrlCenter(r1.dataUrl);
      const decoded2 = await decodeDataUrlCenter(r2.dataUrl);

      return {
        r1Size: [r1.width, r1.height],
        r2Size: [r2.width, r2.height],
        r1Pixel: [r1.rgba[off1], r1.rgba[off1 + 1], r1.rgba[off1 + 2]],
        r2Pixel: [r2.rgba[off2], r2.rgba[off2 + 1], r2.rgba[off2 + 2]],
        decoded1,
        decoded2,
      };
    } finally {
      releaseSceneDraw(built.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testFinalContextLostResetsStoreAndDirty() {
    const { host, canvas } = setupHost();
    const preview = makeSolidDraw(canvas, 64, 48, () => 0x223344);
    S.render = preview.draw;
    S.tools = preview.draw.tools;

    let builtFinal: ReturnType<typeof makeSolidDraw> | null = null;
    window.__wave12BuildScene = (targetCanvas) => {
      builtFinal = makeSolidDraw(targetCanvas, 64, 48, () => 0xcc4488);
      return builtFinal.draw;
    };

    try {
      set({ final: true });
      await buildFinal();
      const oldFinal = S.el.final;
      const prevPictureRev = get().pictureRev;
      S.dirty = false;

      oldFinal.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));

      const kindAfterLost = S.finalRenderer.kind;
      const finalStoreAfterLost = get().final;
      const dirtyAfterLost = S.dirty;
      const pictureRevAdvanced = get().pictureRev > prevPictureRev;
      const replacedFinalCanvas = S.el.final !== oldFinal;
      const newFinalHidden = S.el.final.hidden;

      S.dirty = false;
      oldFinal.dispatchEvent(new Event("webglcontextrestored"));
      const dirtyAfterRestoredOnOld = S.dirty;
      const finalStoreAfterRestoredOnOld = get().final;

      return {
        kindAfterLost,
        finalStoreAfterLost,
        dirtyAfterLost,
        pictureRevAdvanced,
        replacedFinalCanvas,
        newFinalHidden,
        dirtyAfterRestoredOnOld,
        finalStoreAfterRestoredOnOld,
      };
    } finally {
      window.__wave12BuildScene = undefined;
      disposeFinal();
      releaseSceneDraw(preview.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testRenderExportFrameRejectsOnContextLoss() {
    const { host, canvas } = setupHost();
    const first = makeSolidDraw(canvas, 64, 48, () => 0x00ff00);
    let drawCallsA = 0;
    let captureCallsA = 0;
    first.draw.renderFrame = async () => {
      drawCallsA++;
    };
    S.render = first.draw;
    S.tools = first.draw.tools;

    let errBefore = "";
    try {
      first.renderer.forceContextLoss();
      await renderExportFrame(0, () => {
        captureCallsA++;
      });
    } catch (err) {
      errBefore = err instanceof Error ? err.message : String(err);
    } finally {
      releaseSceneDraw(first.draw, canvas);
    }

    const canvasB = document.createElement("canvas");
    canvasB.width = 64;
    canvasB.height = 48;
    host.appendChild(canvasB);
    S.el.canvas = canvasB;
    const second = makeSolidDraw(canvasB, 64, 48, () => 0x00ff00);
    let drawCallsB = 0;
    let captureCallsB = 0;
    second.draw.renderFrame = async () => {
      drawCallsB++;
      second.renderer.forceContextLoss();
    };
    S.render = second.draw;
    S.tools = second.draw.tools;

    let errMid = "";
    try {
      await renderExportFrame(0, () => {
        captureCallsB++;
      });
    } catch (err) {
      errMid = err instanceof Error ? err.message : String(err);
    } finally {
      releaseSceneDraw(second.draw, canvasB);
      S.render = null;
      S.tools = null;
      host.remove();
    }

    return {
      errBefore,
      drawCallsA,
      captureCallsA,
      errMid,
      drawCallsB,
      captureCallsB,
    };
  },

  async testSnapshotEpochAndIsolatedEncoding() {
    const { host, canvas } = setupHost();
    const built = makeSolidDraw(canvas, 64, 48, (t) => (t === 1 ? 0xff0000 : 0x00ff00));
    S.render = built.draw;
    S.tools = built.draw.tools;

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    const origRevoke = URL.revokeObjectURL.bind(URL);
    const origCreate = URL.createObjectURL.bind(URL);
    const revoked: string[] = [];
    const created: string[] = [];
    const pendingBlobs: {
      canvas: HTMLCanvasElement;
      resolve: (b: Blob | null) => void;
    }[] = [];

    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = origCreate(obj);
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      origRevoke(url);
    };
    HTMLCanvasElement.prototype.toBlob = function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
    ) {
      pendingBlobs.push({ canvas: this, resolve: cb });
    };

    try {
      S.t = 1;
      const pClear = takeSnapshot(0);
      while (pendingBlobs.length < 1) await flushTicks();
      const firstEntry = pendingBlobs.shift()!;
      clearPinnedAngle(0);
      firstEntry.resolve(new Blob(["clear-test"], { type: "image/jpeg" }));
      await pClear;

      const slotAfterClear = get().pinnedAngles[0];
      const clearedUrlRevoked = created.length === 1 && revoked.includes(created[0]!);
      const firstCanvasZeroed = firstEntry.canvas.width === 0 && firstEntry.canvas.height === 0;

      S.t = 1;
      const pOld = takeSnapshot(0);
      while (pendingBlobs.length < 1) await flushTicks();
      const oldEntry = pendingBlobs.shift()!;

      S.t = 2;
      const pNew = takeSnapshot(0);
      while (pendingBlobs.length < 1) await flushTicks();
      const newEntry = pendingBlobs.shift()!;

      const distinctCanvases = oldEntry.canvas !== newEntry.canvas;

      newEntry.resolve(new Blob(["new-capture"], { type: "image/jpeg" }));
      await pNew;
      const newPin = get().pinnedAngles[0];
      const newCanvasZeroed = newEntry.canvas.width === 0 && newEntry.canvas.height === 0;

      oldEntry.resolve(new Blob(["old-capture"], { type: "image/jpeg" }));
      await pOld;
      const finalPin = get().pinnedAngles[0];
      const oldCanvasZeroed = oldEntry.canvas.width === 0 && oldEntry.canvas.height === 0;
      const oldUrl = created[2]!;
      const newUrl = created[1]!;

      return {
        slotAfterClear,
        clearedUrlRevoked,
        firstCanvasZeroed,
        distinctCanvases,
        newCanvasZeroed,
        oldCanvasZeroed,
        keptNewPin: finalPin?.url === newPin?.url && finalPin?.t === 2,
        newUrlNotRevoked: !revoked.includes(newUrl),
        oldUrlRevoked: revoked.includes(oldUrl),
      };
    } finally {
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      URL.revokeObjectURL = origRevoke;
      URL.createObjectURL = origCreate;
      clearPinnedAngle(0);
      releaseSceneDraw(built.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testMeterHandlesRejectedWorkletLoad() {
    const { host } = setupHost();
    const unhandled: string[] = [];
    const warnings: string[] = [];
    const onUnhandled = (ev: PromiseRejectionEvent) => {
      ev.preventDefault();
      unhandled.push(String(ev.reason));
    };
    window.addEventListener("unhandledrejection", onUnhandled);
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };

    const origAddModule = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = () => Promise.reject(new Error("worklet blocked"));

    try {
      await startMeter();
      getAudio();
      await flushTicks();
      const unhandledAfterReadyCallback = unhandled.length;
      const warnCountAfterReadyCallback = warnings.length;
      const shortTermIsNegInfinity = readMeter(0).shortTerm === -Infinity;

      let directStartRejected = false;
      await startMeter().catch(() => {
        directStartRejected = true;
      });
      await flushTicks();

      return {
        unhandledAfterReadyCallback,
        warnCountAfterReadyCallback,
        shortTermIsNegInfinity,
        directStartRejected,
        unhandledFinal: unhandled.length,
      };
    } finally {
      stopMeter();
      AudioWorklet.prototype.addModule = origAddModule;
      console.warn = origWarn;
      window.removeEventListener("unhandledrejection", onUnhandled);
      host.remove();
    }
  },

  async testCameraLabEngineContextLossGuards() {
    const canvas = document.createElement("canvas");
    canvas.style.width = "320px";
    canvas.style.height = "180px";
    canvas.width = 320;
    canvas.height = 180;
    document.body.appendChild(canvas);

    const engine = new CameraLabEngine(canvas, { playing: false });
    const renderer = (engine as unknown as { renderer: THREE.WebGLRenderer }).renderer;
    const gl = renderer.getContext();
    const loseExt = gl.getExtension("WEBGL_lose_context");

    try {
      const okUrl = engine.captureDataUrl("image/png");
      const okShot = engine.captureFrame({ width: 160, height: 90, mime: "image/png" });

      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));

      let infoResetsDuringLost = 0;
      const origReset = renderer.info.reset.bind(renderer.info);
      renderer.info.reset = () => {
        infoResetsDuringLost++;
        origReset();
      };
      engine.renderFrameNow();
      renderer.info.reset = origReset;

      let dataUrlErr = "";
      try {
        engine.captureDataUrl();
      } catch (err) {
        dataUrlErr = err instanceof Error ? err.message : String(err);
      }

      let frameErr = "";
      try {
        engine.captureFrame();
      } catch (err) {
        frameErr = err instanceof Error ? err.message : String(err);
      }

      canvas.dispatchEvent(new Event("webglcontextrestored"));
      const restoredShot = engine.captureFrame({ width: 120, height: 68, mime: "image/png" });

      loseExt?.loseContext();
      let glLostFrameErr = "";
      try {
        engine.captureFrame();
      } catch (err) {
        glLostFrameErr = err instanceof Error ? err.message : String(err);
      }

      engine.dispose();
      let disposedErr = "";
      try {
        engine.captureFrame();
      } catch (err) {
        disposedErr = err instanceof Error ? err.message : String(err);
      }

      return {
        okUrlValid: okUrl.startsWith("data:image/png;base64,"),
        okShotSize: [okShot.width, okShot.height],
        infoResetsDuringLost,
        dataUrlErr,
        frameErr,
        restoredValid: restoredShot.dataUrl.startsWith("data:image/png;base64,"),
        glLostFrameErr,
        disposedErr,
      };
    } finally {
      engine.dispose();
      canvas.remove();
    }
  },

  async testOpenFilmDragCaptureAndCancelCleanup() {
    const { host, canvas } = setupHost();
    canvas.style.position = "fixed";
    canvas.style.left = "0px";
    canvas.style.top = "0px";
    canvas.style.width = "200px";
    canvas.style.height = "100px";
    const built = makeSolidDraw(canvas, 200, 100, () => 0x222222);
    const inspection = {
      id: "card-1",
      width: 200,
      height: 100,
      displayWidth: 200,
      displayHeight: 100,
      frameWidth: 200,
      frameHeight: 100,
      x: 0.5,
      y: 0.5,
      rotate: 0,
      hitTest: () => ".title",
      elements: [
        {
          selector: ".title",
          rect: [0, 0, 200, 100] as [number, number, number, number],
          translateMatrix: [1, 0, 0, 1] as [number, number, number, number],
        },
      ],
    };
    const drawWithOpenFilm = Object.assign(built.draw, {
      inspectOpenFilm: () => [inspection],
    });
    S.render = drawWithOpenFilm;
    S.tools = built.draw.tools;

    await openFilmDoc.load();
    openFilmDoc.restore(
      JSON.stringify({
        items: [
          {
            id: "card-1",
            type: "card",
            t: 0,
            dur: 4,
            elements: [{ selector: ".title", translate: [10, 20] }],
          },
        ],
      }),
    );
    const origSave = openFilmDoc.edit.bind(openFilmDoc);
    let editCommitCount = 0;
    openFilmDoc.edit = ((mutate: (d: NonNullable<typeof openFilmDoc.data>) => void) => {
      editCommitCount++;
      mutate(openFilmDoc.data!);
    }) as typeof openFilmDoc.edit;

    const readTranslate = () =>
      openFilmDoc.data?.items[0]?.elements?.[0]?.translate ?? [NaN, NaN];

    const origSetCapture = canvas.setPointerCapture.bind(canvas);
    const origHasCapture = canvas.hasPointerCapture.bind(canvas);
    const origReleaseCapture = canvas.releasePointerCapture.bind(canvas);
    let releasedCount = 0;
    let capturedId: number | null = null;
    canvas.hasPointerCapture = (id: number) => capturedId === id;
    canvas.releasePointerCapture = (id: number) => {
      if (capturedId === id) {
        capturedId = null;
        releasedCount++;
      }
    };

    try {
      canvas.setPointerCapture = () => {
        throw new DOMException("InvalidStateError");
      };
      const downA = new PointerEvent("pointerdown", { pointerId: 1, clientX: 20, clientY: 20 });
      const moveA = new PointerEvent("pointermove", { pointerId: 1, clientX: 60, clientY: 20 });
      const startedWhenThrow = startPageDrag(downA, moveA, [0.1, 0.2]);
      canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 60, clientY: 20 }));
      const committedAfterThrow = [...readTranslate()];
      const commitsAfterCaseA = editCommitCount;

      canvas.setPointerCapture = (id: number) => {
        capturedId = id;
      };
      const beforeBlur = [...readTranslate()];
      const downB = new PointerEvent("pointerdown", { pointerId: 2, clientX: 20, clientY: 20 });
      const moveB = new PointerEvent("pointermove", { pointerId: 2, clientX: 80, clientY: 20 });
      startPageDrag(downB, moveB, [0.1, 0.2]);
      const duringDragB = [...readTranslate()];
      window.dispatchEvent(new Event("blur"));
      const afterBlur = [...readTranslate()];
      const releasedAfterBlur = releasedCount;
      canvas.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 140, clientY: 20 }));
      const afterLateMoveBlur = [...readTranslate()];

      const beforeLost = [...readTranslate()];
      const downC = new PointerEvent("pointerdown", { pointerId: 3, clientX: 20, clientY: 20 });
      const moveC = new PointerEvent("pointermove", { pointerId: 3, clientX: 90, clientY: 20 });
      startPageDrag(downC, moveC, [0.1, 0.2]);
      const duringDragC = [...readTranslate()];
      canvas.dispatchEvent(new Event("lostpointercapture"));
      const afterLost = [...readTranslate()];
      canvas.dispatchEvent(new PointerEvent("pointermove", { pointerId: 3, clientX: 160, clientY: 20 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3, clientX: 160, clientY: 20 }));
      const afterLateMoveAndUpLost = [...readTranslate()];
      const commitsFinal = editCommitCount;

      return {
        startedWhenThrow,
        committedAfterThrow,
        commitsAfterCaseA,
        beforeBlur,
        duringDragB,
        afterBlur,
        releasedAfterBlur,
        afterLateMoveBlur,
        beforeLost,
        duringDragC,
        afterLost,
        afterLateMoveAndUpLost,
        commitsFinal,
      };
    } finally {
      openFilmDoc.edit = origSave;
      canvas.setPointerCapture = origSetCapture;
      canvas.hasPointerCapture = origHasCapture;
      canvas.releasePointerCapture = origReleaseCapture;
      releaseSceneDraw(built.draw, canvas);
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },
});
