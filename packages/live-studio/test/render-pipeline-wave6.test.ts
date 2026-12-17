import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createSwiftShaderWebView } from "./helpers/webview.mjs";

async function openWave6BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave6-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave6-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave6-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave6-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave6-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave6-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave6-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave6-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave6-stub" }, () => ({
            contents:
              "export const DURATION = 10; export const SHOTS = [{ t: 0, name: 's0' }, { t: 4, name: 's1' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave6BuildScene(...args);",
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
      if (path === "/api/film.json") {
        return Response.json({
          name: "wave6-test",
          ratio: "16:9",
          video: false,
          has: {
            cam: false,
            lights: false,
            shots: false,
            text: false,
            adjustment: false,
            timing: false,
            keys: false,
            sound: false,
            voice: false,
            voiceMap: false,
            trials: false,
            choices: false,
            mix: false,
          },
        });
      }
      if (path === "/api/events") {
        return new Response("", { headers: { "content-type": "text/event-stream" } });
      }
      if (path.startsWith("/api/")) {
        return Response.json({});
      }
      return new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });
  const view = await createSwiftShaderWebView({ webgl: true });
  try {
    await view.navigate(server.url.href);
  } catch (err) {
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

describe("Wave-6 spatial teardown & ClipExport frame serialization (#200-1, #200-2)", () => {
  test("prepareSceneTargets runs full isolated teardown and shrinks canvas to 1x1 even when disposeOpenFilm throws", async () => {
    const page = await openWave6BrowserPage();
    try {
      const result = await page.run<{
        sampled: [number, number, number] | null;
        throwOrder: string[];
        throwContextLost: boolean;
        restoredAfterThrow: boolean;
        throwCanvasSize: [number, number] | null;
        aborted: boolean;
        abortOrder: string[];
        abortContextLost: boolean;
        restoredAfterAbort: boolean;
        abortCanvasSize: [number, number] | null;
      }>("testSpatialSceneFullTeardown()");

      const expectedOrder = [
        "disposeOpenFilm",
        "disposeTransitions",
        "dispose",
        "lookdev.dispose",
        "composer.dispose",
        "post.dispose",
        "renderer.dispose",
        "forceContextLoss",
      ];
      expect(result.sampled).not.toBeNull();
      expect(result.sampled![0]).toBeCloseTo(3.2, 2);
      expect(result.throwOrder).toEqual(expectedOrder);
      expect(result.throwContextLost).toBe(true);
      expect(result.restoredAfterThrow).toBe(true);
      expect(result.throwCanvasSize).toEqual([1, 1]);

      expect(result.aborted).toBe(true);
      expect(result.abortOrder).toEqual(expectedOrder);
      expect(result.abortContextLost).toBe(true);
      expect(result.restoredAfterAbort).toBe(true);
      expect(result.abortCanvasSize).toEqual([1, 1]);
    } finally {
      page.close();
    }
  }, 45_000);

  test("renderExportFrame & S.clipExporting serialize behind prewarmShotShader, preserve film camera, and pause start.ts loop", async () => {
    const page = await openWave6BrowserPage();
    try {
      const result = await page.run<{
        events: string[];
        warmPausedDuringExport: boolean;
        needFrameDuringExport: boolean;
        needFrameWhenDirtyDuringExport: boolean;
        extraLoopDrawsDuringExport: number;
        capturedBeforeWarmEnd: boolean;
        skippedNewWarmDuringExport: boolean;
        exportSeenFreeOn: boolean | null;
        exportSeenPixelRatio: number;
        exportSeenNonZeroRed: boolean;
        freeOnStillHeldBeforeFinally: boolean;
        freeOnRestoredAfterFinally: boolean;
        needFrameAfterExport: boolean;
        resumedLoopDrawsAfterExport: number;
      }>("testClipExportSerializationAndLoopSuppression()");

      expect(result.warmPausedDuringExport).toBe(true);
      expect(result.needFrameDuringExport).toBe(false);
      expect(result.needFrameWhenDirtyDuringExport).toBe(false);
      expect(result.extraLoopDrawsDuringExport).toBe(0);
      expect(result.capturedBeforeWarmEnd).toBe(false);
      expect(result.skippedNewWarmDuringExport).toBe(true);
      expect(result.exportSeenFreeOn).toBe(false);
      expect(result.exportSeenPixelRatio).toBe(1);
      expect(result.exportSeenNonZeroRed).toBe(true);
      expect(result.freeOnStillHeldBeforeFinally).toBe(false);
      expect(result.freeOnRestoredAfterFinally).toBe(true);
      expect(result.needFrameAfterExport).toBe(true);
      expect(result.resumedLoopDrawsAfterExport).toBeGreaterThan(0);

      const warmEndIdx = result.events.indexOf("compileAsync:end");
      const exportRenderIdx = result.events.indexOf("renderFrame:1.25:free=false");
      const exportCaptureIdx = result.events.indexOf("export:capture");
      expect(warmEndIdx).toBeGreaterThanOrEqual(0);
      expect(exportRenderIdx).toBeGreaterThan(warmEndIdx);
      expect(exportCaptureIdx).toBeGreaterThan(exportRenderIdx);
    } finally {
      page.close();
    }
  }, 45_000);
});
