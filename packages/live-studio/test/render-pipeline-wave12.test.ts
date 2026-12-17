import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createSwiftShaderWebView } from "./helpers/webview.mjs";

async function openWave12BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave12-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave12-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave12-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave12-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave12-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave12-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave12-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave12-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], shots: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave12-stub" }, () => ({
            contents:
              "export const DURATION = 6; export const SHOTS = [{ id: 's0', t: 0, name: 'Intro' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (c, w, h, d) => { if (typeof window.__wave12BuildScene === 'function') return window.__wave12BuildScene(c, w, h, d); throw new Error('unexpected buildScene'); };",
            loader: "js",
          }));
        },
      },
    ],
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const path = new URL(req.url).pathname;
      const file = files.get(path);
      if (file) return new Response(file);
      if (path === "/api/openfilm") {
        return Response.json({
          version: "v1",
          data: {
            items: [
              {
                id: "card-1",
                type: "card",
                t: 0,
                dur: 4,
                elements: [{ selector: ".title", translate: [10, 20] }],
              },
            ],
          },
        });
      }
      if (path.startsWith("/api/")) return Response.json({});
      return new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });
  const view = await createSwiftShaderWebView({ webgl: true });
  try {
    await view.navigate(server.url.href);
  } catch (err) {
    view.close();
    server.stop(true);
    throw err;
  }
  return {
    run: <T,>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      view.close();
      server.stop(true);
    },
  };
}

describe("Wave-12 render pipeline fixes (#482)", () => {
  let page: Awaited<ReturnType<typeof openWave12BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave12BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("shutter accumulator disposes cleanly and removes cache entry before dispose when makeAccumulator throws", async () => {
    const result = await page!.run<{
      hiddenAfterFirst: boolean;
      pxFirst: number[];
      programsAfterFirst: number;
      hiddenAfterDispose: boolean;
      programsAfterRecreate: number;
      pxAfterRecreate: number[];
      throwErr: string;
      programsAfterRecovery: number;
      hiddenAfterRecovery: boolean;
      pxAfterRecovery: number[];
      hiddenAfterPagehideDispose: boolean;
    }>("testShutterLifecycleAndDeleteBeforeDispose()");

    expect(result.hiddenAfterFirst).toBe(false);
    expect(result.pxFirst[1]).toBeGreaterThan(150);
    expect(result.programsAfterFirst).toBeGreaterThan(0);
    expect(result.hiddenAfterDispose).toBe(true);
    expect(result.programsAfterRecreate).toBeGreaterThan(result.programsAfterFirst);
    expect(result.pxAfterRecreate[1]).toBeGreaterThan(150);
    expect(result.throwErr).toContain("simulated accumulator OOM");
    expect(result.programsAfterRecovery).toBeGreaterThan(result.programsAfterRecreate);
    expect(result.hiddenAfterRecovery).toBe(false);
    expect(result.pxAfterRecovery[1]).toBeGreaterThan(150);
    expect(result.hiddenAfterPagehideDispose).toBe(true);
  }, 45_000);

  test("captureAt serializes pooled canvas sizing, drawImage, getImageData, and toDataURL inside queueFrame", async () => {
    const result = await page!.run<{
      r1Size: [number, number];
      r2Size: [number, number];
      r1Pixel: number[];
      r2Pixel: number[];
      decoded1: { width: number; height: number; center: number[] };
      decoded2: { width: number; height: number; center: number[] };
    }>("testCaptureAtSerializesPooledCanvas()");

    expect(result.r1Size).toEqual([160, 90]);
    expect(result.r2Size).toEqual([96, 54]);
    expect(result.r1Pixel[0]).toBeGreaterThan(200);
    expect(result.r1Pixel[1]).toBeLessThan(30);
    expect(result.r1Pixel[2]).toBeGreaterThan(200);
    expect(result.r2Pixel[0]).toBeLessThan(30);
    expect(result.r2Pixel[1]).toBeGreaterThan(200);
    expect(result.r2Pixel[2]).toBeGreaterThan(200);
    expect([result.decoded1.width, result.decoded1.height]).toEqual([160, 90]);
    expect(result.decoded1.center[0]).toBeGreaterThan(200);
    expect(result.decoded1.center[1]).toBeLessThan(30);
    expect(result.decoded1.center[2]).toBeGreaterThan(200);
    expect([result.decoded2.width, result.decoded2.height]).toEqual([96, 54]);
    expect(result.decoded2.center[0]).toBeLessThan(30);
    expect(result.decoded2.center[1]).toBeGreaterThan(200);
    expect(result.decoded2.center[2]).toBeGreaterThan(200);
  }, 45_000);

  test("S.el.final webglcontextlost resets store final flag, marks dirty, invalidates pictures, and ignores old restore", async () => {
    const result = await page!.run<{
      kindAfterLost: string;
      finalStoreAfterLost: boolean;
      dirtyAfterLost: boolean;
      pictureRevAdvanced: boolean;
      replacedFinalCanvas: boolean;
      newFinalHidden: boolean;
      dirtyAfterRestoredOnOld: boolean;
      finalStoreAfterRestoredOnOld: boolean;
    }>("testFinalContextLostResetsStoreAndDirty()");

    expect(result.kindAfterLost).toBe("idle");
    expect(result.finalStoreAfterLost).toBe(false);
    expect(result.dirtyAfterLost).toBe(true);
    expect(result.pictureRevAdvanced).toBe(true);
    expect(result.replacedFinalCanvas).toBe(true);
    expect(result.newFinalHidden).toBe(true);
    expect(result.dirtyAfterRestoredOnOld).toBe(false);
    expect(result.finalStoreAfterRestoredOnOld).toBe(false);
  }, 45_000);

  test("renderExportFrame rejects on WebGL context loss before draw and mid-draw without invoking capture", async () => {
    const result = await page!.run<{
      errBefore: string;
      drawCallsA: number;
      captureCallsA: number;
      errMid: string;
      drawCallsB: number;
      captureCallsB: number;
    }>("testRenderExportFrameRejectsOnContextLoss()");

    expect(result.errBefore).toContain("WebGL context lost");
    expect(result.drawCallsA).toBe(0);
    expect(result.captureCallsA).toBe(0);
    expect(result.errMid).toContain("WebGL context lost");
    expect(result.drawCallsB).toBe(1);
    expect(result.captureCallsB).toBe(0);
  }, 45_000);

  test("takeSnapshot per-slot epoch prevents cleared-slot resurrection, out-of-order overwrites, and pooled canvas races", async () => {
    const result = await page!.run<{
      slotAfterClear: unknown;
      clearedUrlRevoked: boolean;
      firstCanvasZeroed: boolean;
      distinctCanvases: boolean;
      newCanvasZeroed: boolean;
      oldCanvasZeroed: boolean;
      keptNewPin: boolean;
      newUrlNotRevoked: boolean;
      oldUrlRevoked: boolean;
    }>("testSnapshotEpochAndIsolatedEncoding()");

    expect(result.slotAfterClear).toBeNull();
    expect(result.clearedUrlRevoked).toBe(true);
    expect(result.firstCanvasZeroed).toBe(true);
    expect(result.distinctCanvases).toBe(true);
    expect(result.newCanvasZeroed).toBe(true);
    expect(result.oldCanvasZeroed).toBe(true);
    expect(result.keptNewPin).toBe(true);
    expect(result.newUrlNotRevoked).toBe(true);
    expect(result.oldUrlRevoked).toBe(true);
  }, 45_000);

  test("startMeter handles rejected AudioWorklet load without unhandled rejections", async () => {
    const result = await page!.run<{
      unhandledAfterReadyCallback: number;
      warnCountAfterReadyCallback: number;
      shortTermIsNegInfinity: boolean;
      directStartRejected: boolean;
      unhandledFinal: number;
    }>("testMeterHandlesRejectedWorkletLoad()");

    expect(result.unhandledAfterReadyCallback).toBe(0);
    expect(result.warnCountAfterReadyCallback).toBeGreaterThan(0);
    expect(result.shortTermIsNegInfinity).toBe(true);
    expect(result.directStartRejected).toBe(true);
    expect(result.unhandledFinal).toBe(0);
  }, 45_000);

  test("CameraLabEngine guards renderFrameNow, captureDataUrl, and captureFrame against lost WebGL context and disposal", async () => {
    const result = await page!.run<{
      okUrlValid: boolean;
      okShotSize: [number, number];
      infoResetsDuringLost: number;
      dataUrlErr: string;
      frameErr: string;
      restoredValid: boolean;
      glLostFrameErr: string;
      disposedErr: string;
    }>("testCameraLabEngineContextLossGuards()");

    expect(result.okUrlValid).toBe(true);
    expect(result.okShotSize).toEqual([160, 90]);
    expect(result.infoResetsDuringLost).toBe(0);
    expect(result.dataUrlErr).toContain("WebGL context is lost");
    expect(result.frameErr).toContain("WebGL context is lost");
    expect(result.restoredValid).toBe(true);
    expect(result.glLostFrameErr).toContain("WebGL context is lost");
    expect(result.disposedErr).toContain("disposed");
  }, 45_000);

  test("startPageDrag guards setPointerCapture and cleans up listeners on blur and lostpointercapture", async () => {
    const result = await page!.run<{
      startedWhenThrow: boolean;
      committedAfterThrow: number[];
      commitsAfterCaseA: number;
      beforeBlur: number[];
      duringDragB: number[];
      afterBlur: number[];
      releasedAfterBlur: number;
      afterLateMoveBlur: number[];
      beforeLost: number[];
      duringDragC: number[];
      afterLost: number[];
      afterLateMoveAndUpLost: number[];
      commitsFinal: number;
    }>("testOpenFilmDragCaptureAndCancelCleanup()");

    expect(result.startedWhenThrow).toBe(true);
    expect(result.committedAfterThrow[0]).toBeGreaterThan(10);
    expect(result.commitsAfterCaseA).toBe(1);
    expect(result.duringDragB[0]).not.toBe(result.beforeBlur[0]);
    expect(result.afterBlur).toEqual(result.beforeBlur);
    expect(result.releasedAfterBlur).toBe(1);
    expect(result.afterLateMoveBlur).toEqual(result.beforeBlur);
    expect(result.duringDragC[0]).not.toBe(result.beforeLost[0]);
    expect(result.afterLost).toEqual(result.beforeLost);
    expect(result.afterLateMoveAndUpLost).toEqual(result.beforeLost);
    expect(result.commitsFinal).toBe(1);
  }, 45_000);
});
