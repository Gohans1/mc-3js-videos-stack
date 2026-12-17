import type { Draw } from "film/scene";
import * as THREE from "three";

import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { releaseSceneDraw } from "../../app/picture/release-scene";
import {
  attachRendererDiagnostics,
  buildFinal,
  disposeFinal,
} from "../../app/picture/render";

declare global {
  interface Window {
    __wave10BuildScene?: (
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

const settleEvents = () =>
  new Promise<void>((resolve) => {
    setTimeout(() => setTimeout(resolve, 25), 25);
  });

const waitForContextLost = (canvas: HTMLCanvasElement, trigger: () => void, timeoutMs = 2000) =>
  new Promise<{ fired: boolean; defaultPrevented: boolean }>((resolve) => {
    let done = false;
    const onLost = (event: Event) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      canvas.removeEventListener("webglcontextlost", onLost);
      resolve({ fired: true, defaultPrevented: event.defaultPrevented });
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      canvas.removeEventListener("webglcontextlost", onLost);
      resolve({ fired: false, defaultPrevented: false });
    }, timeoutMs);
    canvas.addEventListener("webglcontextlost", onLost);
    trigger();
  });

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
  host.append(canvas, finalCanvas, shutter);
  document.body.appendChild(host);
  S.el = {
    ...S.el,
    stage: host,
    view: host,
    canvas,
    final: finalCanvas,
    shutter,
    ink: document.createElement("canvas"),
    filmview: document.createElement("canvas"),
    minimap: document.createElement("canvas"),
    textsel: document.createElement("div"),
  } as typeof S.el;
  S.film = "wave10";
  S.t = 0;
  S.playing = false;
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
  });
  return { host, canvas, finalCanvas, shutter };
};

const makeThreeDraw = (targetCanvas: HTMLCanvasElement, w: number, h: number) => {
  const renderer = new THREE.WebGLRenderer({ canvas: targetCanvas, preserveDrawingBuffer: true });
  renderer.setSize(Math.min(w, 64), Math.min(h, 64), false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
  const free = {
    on: false,
    fov: 50,
    p: new THREE.Vector3(0, 1, 5),
    l: new THREE.Vector3(0, 1, 0),
  };
  const gl = renderer.getContext();
  const draw = Object.assign(
    () => {
      renderer.render(scene, camera);
    },
    {
      renderFrame: async () => {
        renderer.render(scene, camera);
      },
      dispose: () => {},
      tools: { scene, camera, renderer, free, look: new THREE.Vector3() },
    },
  ) as unknown as Draw;
  return { draw, renderer, gl };
};

Object.assign(window, {
  async testIntentionalTeardownAndUnexpectedContextLoss() {
    const { host, canvas: previewCanvas } = setupHost();
    const previewBuilt = makeThreeDraw(previewCanvas, 64, 64);
    S.render = previewBuilt.draw;
    S.tools = previewBuilt.draw.tools;

    const builtDraws: ReturnType<typeof makeThreeDraw>[] = [];
    window.__wave10BuildScene = (targetCanvas, w, h) => {
      const built = makeThreeDraw(targetCanvas, w, h);
      builtDraws.push(built);
      return built.draw;
    };

    try {
      set({ error: null });
      await buildFinal();
      const firstFinalCanvas = S.el.final;
      const firstFinalGl = builtDraws[0]!.gl;
      let firstFinalDefaultPrevented = false;
      firstFinalCanvas.addEventListener("webglcontextlost", (event) => {
        if (event.defaultPrevented) firstFinalDefaultPrevented = true;
      });

      disposeFinal();
      await buildFinal();
      const secondFinalCanvas = S.el.final;
      const secondFinalDraw =
        S.finalRenderer.kind === "ready" ? S.finalRenderer.draw : null;
      await settleEvents();

      const manualStaleEvent = new Event("webglcontextlost", { cancelable: true });
      firstFinalCanvas.dispatchEvent(manualStaleEvent);

      const errorAfterDisposeAndRebuild = get().error;
      const firstFinalContextLost = firstFinalGl.isContextLost();
      const secondStillReadyAfterStale =
        S.finalRenderer.kind === "ready" &&
        S.finalRenderer.draw === secondFinalDraw &&
        S.el.final === secondFinalCanvas;
      const staleManualDefaultPrevented = manualStaleEvent.defaultPrevented;

      const fakeReplacement = document.createElement("canvas");
      S.el.final = fakeReplacement;
      const externalSwapEvent = new Event("webglcontextlost", { cancelable: true });
      secondFinalCanvas.dispatchEvent(externalSwapEvent);
      const guardedAgainstExternalSwap =
        S.finalRenderer.kind === "ready" && S.finalRenderer.draw === secondFinalDraw;
      S.el.final = secondFinalCanvas;
      disposeFinal();
      await settleEvents();
      set({ error: null });

      let previewLostCalls = 0;
      attachRendererDiagnostics(previewBuilt.renderer, previewCanvas, {
        label: "preview",
        onContextLost: () => {
          previewLostCalls++;
        },
      });
      let previewPagehideDefaultPrevented = false;
      previewCanvas.addEventListener("webglcontextlost", (event) => {
        if (event.defaultPrevented) previewPagehideDefaultPrevented = true;
      });
      releaseSceneDraw(previewBuilt.draw, previewCanvas);
      await settleEvents();
      const errorAfterPagehideRelease = get().error;
      const previewContextLostAfterRelease = previewBuilt.gl.isContextLost();

      const freshPreviewCanvas = document.createElement("canvas");
      freshPreviewCanvas.width = 64;
      freshPreviewCanvas.height = 64;
      host.appendChild(freshPreviewCanvas);
      const freshPreviewBuilt = makeThreeDraw(freshPreviewCanvas, 64, 64);
      let unexpectedPreviewLostCalls = 0;
      attachRendererDiagnostics(freshPreviewBuilt.renderer, freshPreviewCanvas, {
        label: "preview",
        onContextLost: () => {
          unexpectedPreviewLostCalls++;
        },
      });
      set({ error: null });
      const unexpectedPreviewEvent = await waitForContextLost(freshPreviewCanvas, () => {
        freshPreviewBuilt.gl.getExtension("WEBGL_lose_context")?.loseContext();
      });
      const unexpectedPreviewError = get().error;
      releaseSceneDraw(freshPreviewBuilt.draw, freshPreviewCanvas);

      set({ error: null });
      await buildFinal();
      const liveFinalCanvas = S.el.final;
      const liveFinalGl = builtDraws[builtDraws.length - 1]!.gl;
      const unexpectedFinalEvent = await waitForContextLost(liveFinalCanvas, () => {
        liveFinalGl.getExtension("WEBGL_lose_context")?.loseContext();
      });
      const unexpectedFinalError = get().error;
      const finalKindAfterUnexpectedLoss = S.finalRenderer.kind;

      return {
        firstFinalContextLost,
        firstFinalDefaultPrevented,
        staleManualDefaultPrevented,
        errorAfterDisposeAndRebuild,
        secondStillReadyAfterStale,
        guardedAgainstExternalSwap,
        previewContextLostAfterRelease,
        previewLostCalls,
        previewPagehideDefaultPrevented,
        errorAfterPagehideRelease,
        unexpectedPreviewFired: unexpectedPreviewEvent.fired,
        unexpectedPreviewDefaultPrevented: unexpectedPreviewEvent.defaultPrevented,
        unexpectedPreviewLostCalls,
        unexpectedPreviewError,
        unexpectedFinalFired: unexpectedFinalEvent.fired,
        unexpectedFinalDefaultPrevented: unexpectedFinalEvent.defaultPrevented,
        unexpectedFinalError,
        finalKindAfterUnexpectedLoss,
      };
    } finally {
      window.__wave10BuildScene = undefined;
      disposeFinal();
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },

  async testFailedBuildFinalLosesWebGLContext() {
    const { host } = setupHost();
    try {
      set({ error: null });
      let failedCanvas: HTMLCanvasElement | null = null;
      let failedGl: WebGLRenderingContextBase | null = null;
      window.__wave10BuildScene = async (targetCanvas, w, h) => {
        failedCanvas = targetCanvas;
        const renderer = new THREE.WebGLRenderer({ canvas: targetCanvas });
        renderer.setSize(Math.min(w, 64), Math.min(h, 64), false);
        failedGl = renderer.getContext();
        await Promise.resolve();
        throw new Error("HDRI asset load failed");
      };

      let normalErr = "";
      try {
        await buildFinal();
      } catch (err) {
        normalErr = err instanceof Error ? err.message : String(err);
      }
      await settleEvents();

      const normalContextLost = Boolean(
        failedGl && (failedGl as WebGLRenderingContextBase).isContextLost(),
      );
      const normalCanvasSize = failedCanvas
        ? [(failedCanvas as HTMLCanvasElement).width, (failedCanvas as HTMLCanvasElement).height]
        : null;
      const normalCanvasReplaced = S.el.final !== failedCanvas;
      const normalFinalKind = S.finalRenderer.kind;
      const normalErrorOverlay = get().error;

      let cancelledCanvas: HTMLCanvasElement | null = null;
      let cancelledGl: WebGLRenderingContextBase | null = null;
      const entered = deferred();
      const gate = deferred();
      window.__wave10BuildScene = async (targetCanvas, w, h) => {
        cancelledCanvas = targetCanvas;
        const renderer = new THREE.WebGLRenderer({ canvas: targetCanvas });
        renderer.setSize(Math.min(w, 64), Math.min(h, 64), false);
        cancelledGl = renderer.getContext();
        entered.resolve();
        await gate.promise;
        throw new Error("late post-cancel failure");
      };

      const pending = buildFinal();
      await entered.promise;
      disposeFinal();
      gate.resolve();
      let cancelErrName = "";
      try {
        await pending;
      } catch (err) {
        cancelErrName = err instanceof Error ? err.name : String(err);
      }
      await settleEvents();

      const cancelledContextLost = Boolean(
        cancelledGl && (cancelledGl as WebGLRenderingContextBase).isContextLost(),
      );
      const cancelledCanvasSize = cancelledCanvas
        ? [
            (cancelledCanvas as HTMLCanvasElement).width,
            (cancelledCanvas as HTMLCanvasElement).height,
          ]
        : null;
      const cancelledErrorOverlay = get().error;

      return {
        normalErr,
        normalContextLost,
        normalCanvasSize,
        normalCanvasReplaced,
        normalFinalKind,
        normalErrorOverlay,
        cancelErrName,
        cancelledContextLost,
        cancelledCanvasSize,
        cancelledErrorOverlay,
      };
    } finally {
      window.__wave10BuildScene = undefined;
      disposeFinal();
      S.render = null;
      S.tools = null;
      host.remove();
    }
  },
});
