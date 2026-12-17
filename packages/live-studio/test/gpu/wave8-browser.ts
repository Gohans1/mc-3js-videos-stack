import type { Draw } from "film/scene";
import * as THREE from "three";

import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import {
  captureFinalFrame,
  capturePreviewFrame,
  disposeFinal,
  drawFinal,
  readSceneFrame,
  render,
  setFinal,
} from "../../app/picture/render";
import { clearPinnedAngle, takeSnapshot } from "../../app/picture/snapshot";
import { exportStill } from "../../app/picture/still";
import { makeAccumulator } from "../../render/accum";

declare global {
  interface Window {
    __wave8BuildScene?: (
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
  S.film = "wave8";
  S.t = 1;
  S.playing = false;
  S.dragging = null;
  S.clipExporting = false;
  S.dirty = false;
  S.finalAt = -1;
  set({
    final: false,
    filmView: "m",
    free: false,
    loading: "",
    ready: true,
    meter: false,
    liveLanes: false,
    note: "",
    pinnedAngles: [null, null, null, null],
    preview: {
      ...get().preview,
      motionBlur: false,
      clean: false,
      reduced: false,
    },
  });
  return { host, canvas, finalCanvas, shutter };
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
  const free = {
    on: false,
    fov: 50,
    p: new THREE.Vector3(0, 1.5, 5),
    l: new THREE.Vector3(0, 1.5, 0),
  };
  const renderFrame = async (t: number) => {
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
  async testBug1ClipExportGatingAndStillOverlap() {
    const { host, canvas } = setupHost();
    setFilmSource({
      DURATION: 4,
      SHOTS: [{ t: 0, name: "s0" }],
      SHOTS_OUT: [{ t: 0, name: "s0" }],
      applyEdit() {},
    });
    let mainDraws = 0;
    let finalBuilds = 0;
    let finalDraws = 0;
    const mainBuilt = makeThreeDraw(canvas, 64, 64, () => {
      mainDraws++;
    });
    S.render = mainBuilt.draw;
    S.tools = mainBuilt.draw.tools;

    const origPicker = window.showSaveFilePicker;
    let pickerCalls = 0;
    const savedBlobSizes: number[] = [];
    window.showSaveFilePicker = async () => {
      pickerCalls++;
      return {
        name: "still.png",
        createWritable: async () => ({
          write: async (b: Blob) => {
            savedBlobSizes.push(b.size);
          },
          close: async () => {},
        }),
      } as unknown as FileSystemFileHandle;
    };

    window.__wave8BuildScene = (targetCanvas, w, h) => {
      finalBuilds++;
      return makeThreeDraw(targetCanvas, Math.min(w, 64), Math.min(h, 64), () => {
        finalDraws++;
      }).draw;
    };

    try {
      S.clipExporting = true;
      let renderCb = false;
      let readCb = false;
      let previewCb = false;
      let finalCb = false;
      await render(1, () => {
        renderCb = true;
      });
      await readSceneFrame(1, () => {
        readCb = true;
      });
      await capturePreviewFrame(1, false, () => {
        previewCb = true;
      });
      await captureFinalFrame(1, () => {
        finalCb = true;
      });
      await drawFinal();
      await setFinal(true);
      const setFinalFeedback = get().status;
      await exportStill();
      const exportStillFeedback = get().status;

      const gated = {
        mainDraws,
        finalBuilds,
        finalDraws,
        pickerCalls,
        renderCb,
        readCb,
        previewCb,
        finalCb,
        finalFlag: get().final,
        setFinalFeedback,
        exportStillFeedback,
      };

      S.clipExporting = false;
      const buildEntered = deferred();
      const buildGate = deferred();
      let overlapBuilds = 0;
      let firstFinalGl: WebGLRenderingContextBase | null = null;
      window.__wave8BuildScene = async (targetCanvas, w, h) => {
        overlapBuilds++;
        buildEntered.resolve();
        await buildGate.promise;
        const built = makeThreeDraw(targetCanvas, Math.min(w, 64), Math.min(h, 64), () => {
          finalDraws++;
        });
        firstFinalGl = built.gl;
        return built.draw;
      };

      const p1 = exportStill();
      await buildEntered.promise;
      const p2 = exportStill();
      await p2;
      const overlapFeedback = get().status;
      const rendererKindWhileP1Running = S.finalRenderer.kind;
      buildGate.resolve();
      await p1;

      const finalKindAfterP1 = S.finalRenderer.kind;
      const firstFinalLostAfterP1 = Boolean(
        firstFinalGl && (firstFinalGl as WebGLRenderingContextBase).isContextLost(),
      );

      return {
        gated,
        overlap: {
          overlapBuilds,
          pickerCalls,
          savedBlobSizes,
          overlapFeedback,
          rendererKindWhileP1Running,
          finalKindAfterP1,
          firstFinalLostAfterP1,
        },
      };
    } finally {
      window.showSaveFilePicker = origPicker;
      S.clipExporting = false;
      disposeFinal();
      S.render = null;
      S.tools = null;
      mainBuilt.renderer.dispose();
      mainBuilt.renderer.forceContextLoss();
      host.remove();
    }
  },

  async testBug2ClearPinnedAngleRevokesBlobUrl() {
    const { host, canvas } = setupHost();
    setFilmSource({
      DURATION: 4,
      SHOTS: [{ t: 0, name: "s0" }],
      SHOTS_OUT: [{ t: 0, name: "s0" }],
      applyEdit() {},
    });
    const mainBuilt = makeThreeDraw(canvas, 64, 64);
    S.render = mainBuilt.draw;
    S.tools = mainBuilt.draw.tools;

    const origRenderFrame = mainBuilt.draw.renderFrame!;
    const origRevoke = URL.revokeObjectURL.bind(URL);
    const revoked: string[] = [];
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      origRevoke(url);
    };

    try {
      await takeSnapshot(0);
      const pinnedUrl = get().pinnedAngles[0]?.url ?? "";
      clearPinnedAngle(0);
      const slotAfterClear = get().pinnedAngles[0];
      const revokedCountAfterFirstClear = revoked.length;
      clearPinnedAngle(0);
      clearPinnedAngle(99);
      const revokedCountAfterIdempotent = revoked.length;

      set({
        pinnedAngles: [
          { url: "data:image/jpeg;base64,AAAA", t: 1, view: null },
          null,
          null,
          null,
        ],
      });
      clearPinnedAngle(0);
      const slotAfterDataUrlClear = get().pinnedAngles[0];
      const revokedCountAfterDataUrl = revoked.length;

      const blockerEntered = deferred();
      const blockerGate = deferred();
      mainBuilt.draw.renderFrame = async (t: number) => {
        blockerEntered.resolve();
        await blockerGate.promise;
        await origRenderFrame(t);
      };
      const queuedRender = render(1);
      await blockerEntered.promise;
      const queuedSnapshot = takeSnapshot(1);
      S.clipExporting = true;
      blockerGate.resolve();
      await queuedRender;
      await queuedSnapshot;
      const midExportSnapshotFeedback = get().status;

      return {
        pinnedStartsWithBlob: pinnedUrl.startsWith("blob:"),
        revokedIncludesPinned: revoked.includes(pinnedUrl),
        slotAfterClear,
        revokedCountAfterFirstClear,
        revokedCountAfterIdempotent,
        slotAfterDataUrlClear,
        revokedCountAfterDataUrl,
        midExportSnapshotFeedback,
      };
    } finally {
      S.clipExporting = false;
      mainBuilt.draw.renderFrame = origRenderFrame;
      URL.revokeObjectURL = origRevoke;
      S.render = null;
      S.tools = null;
      mainBuilt.renderer.dispose();
      mainBuilt.renderer.forceContextLoss();
      host.remove();
    }
  },

  testBug3AccumulatorDisposeAndInitErrorCleanup() {
    const ownAcc = makeAccumulator(32, 16);
    const ownCanvas = ownAcc.resolve();
    const ownGl = ownCanvas.getContext("webgl2")!;
    const ownBefore = {
      w: ownCanvas.width,
      h: ownCanvas.height,
      lost: ownGl.isContextLost(),
    };
    ownAcc.dispose();
    ownAcc.dispose();
    const ownAfter = {
      w: ownCanvas.width,
      h: ownCanvas.height,
      lost: ownGl.isContextLost(),
    };

    const sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = 32;
    sharedCanvas.height = 16;
    const sharedGl = sharedCanvas.getContext("webgl2", { antialias: false })!;
    const sharedAcc = makeAccumulator(32, 16, sharedGl, () => {});
    sharedAcc.dispose();
    const sharedAfter = {
      w: sharedCanvas.width,
      h: sharedCanvas.height,
      lost: sharedGl.isContextLost(),
    };
    sharedGl.getExtension("WEBGL_lose_context")?.loseContext();
    sharedCanvas.width = 0;
    sharedCanvas.height = 0;

    const origCreate = document.createElement.bind(document);
    let noFloatCanvas: HTMLCanvasElement | null = null;
    let noFloatGl: WebGL2RenderingContext | null = null;
    let noFloatThrew = false;
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options);
      if (tag === "canvas" && !noFloatCanvas) {
        noFloatCanvas = el as HTMLCanvasElement;
        const origGetCtx = noFloatCanvas.getContext.bind(noFloatCanvas);
        noFloatCanvas.getContext = ((id: string, opts?: unknown) => {
          const ctx = origGetCtx(id as "webgl2", opts as WebGLContextAttributes) as
            | WebGL2RenderingContext
            | null;
          if (id === "webgl2" && ctx) {
            noFloatGl = ctx;
            const origExt = ctx.getExtension.bind(ctx);
            ctx.getExtension = ((name: string) =>
              name === "EXT_color_buffer_float" ? null : origExt(name)) as typeof ctx.getExtension;
          }
          return ctx;
        }) as typeof noFloatCanvas.getContext;
      }
      return el;
    }) as typeof document.createElement;
    try {
      makeAccumulator(32, 16);
    } catch {
      noFloatThrew = true;
    } finally {
      document.createElement = origCreate;
    }

    let linkFailCanvas: HTMLCanvasElement | null = null;
    let linkFailGl: WebGL2RenderingContext | null = null;
    let linkFailThrew = false;
    let deletedPrograms = 0;
    let deletedShaders = 0;
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options);
      if (tag === "canvas" && !linkFailCanvas) {
        linkFailCanvas = el as HTMLCanvasElement;
        const origGetCtx = linkFailCanvas.getContext.bind(linkFailCanvas);
        linkFailCanvas.getContext = ((id: string, opts?: unknown) => {
          const ctx = origGetCtx(id as "webgl2", opts as WebGLContextAttributes) as
            | WebGL2RenderingContext
            | null;
          if (id === "webgl2" && ctx) {
            linkFailGl = ctx;
            const origGetParam = ctx.getProgramParameter.bind(ctx);
            const origDelProg = ctx.deleteProgram.bind(ctx);
            const origDelShader = ctx.deleteShader.bind(ctx);
            ctx.getProgramParameter = ((prog: WebGLProgram, pname: number) =>
              pname === ctx.LINK_STATUS ? false : origGetParam(prog, pname)) as typeof ctx.getProgramParameter;
            ctx.deleteProgram = ((prog: WebGLProgram | null) => {
              if (prog) deletedPrograms++;
              origDelProg(prog);
            }) as typeof ctx.deleteProgram;
            ctx.deleteShader = ((sh: WebGLShader | null) => {
              if (sh) deletedShaders++;
              origDelShader(sh);
            }) as typeof ctx.deleteShader;
          }
          return ctx;
        }) as typeof linkFailCanvas.getContext;
      }
      return el;
    }) as typeof document.createElement;
    try {
      makeAccumulator(32, 16);
    } catch {
      linkFailThrew = true;
    } finally {
      document.createElement = origCreate;
    }

    return {
      ownBefore,
      ownAfter,
      sharedAfter,
      noFloat: {
        threw: noFloatThrew,
        w: (noFloatCanvas as HTMLCanvasElement | null)?.width ?? -1,
        h: (noFloatCanvas as HTMLCanvasElement | null)?.height ?? -1,
        lost: Boolean((noFloatGl as WebGL2RenderingContext | null)?.isContextLost()),
      },
      linkFail: {
        threw: linkFailThrew,
        w: (linkFailCanvas as HTMLCanvasElement | null)?.width ?? -1,
        h: (linkFailCanvas as HTMLCanvasElement | null)?.height ?? -1,
        lost: Boolean((linkFailGl as WebGL2RenderingContext | null)?.isContextLost()),
        deletedPrograms,
        deletedShaders,
      },
    };
  },
});
