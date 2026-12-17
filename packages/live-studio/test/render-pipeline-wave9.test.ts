import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createSwiftShaderWebView } from "./helpers/webview.mjs";

async function openWave9BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave9-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave9-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave9-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave9-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave9-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave9-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave9-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave9-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], shots: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave9-stub" }, () => ({
            contents:
              "export const DURATION = 6; export const SHOTS = [{ id: 's0', t: 0, name: 'Intro' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = () => { throw new Error('unexpected buildScene'); };",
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

describe("Wave-9 browser render pipeline fix (#341 drawnView serialization & clipExporting gate)", () => {
  let page: Awaited<ReturnType<typeof openWave9BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave9BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("gates addKeyHere, applyCameraView (applyPinnedFraming/saveView), and splitShot during S.clipExporting without invoking S.render", async () => {
    const result = await page!.run<{
      syncCalls: number;
      asyncCalls: number;
      dirtyAfter: boolean;
      keysUnchanged: boolean;
      shotsUnchanged: boolean;
      addKeyStatus: string;
      applyPinStatus: string;
      saveViewStatus: string;
      splitStatus: string;
    }>("testClipExportBlocksCameraSampling()");

    expect(result.syncCalls).toBe(0);
    expect(result.asyncCalls).toBe(0);
    expect(result.dirtyAfter).toBe(false);
    expect(result.keysUnchanged).toBe(true);
    expect(result.shotsUnchanged).toBe(true);
    expect(result.addKeyStatus).toContain("clip export");
    expect(result.applyPinStatus).toContain("clip export");
    expect(result.saveViewStatus).toContain("clip export");
    expect(result.splitStatus).toContain("clip export");
  }, 45_000);

  test("serializes drawnView behind in-flight queueFrame renders, captures async renderFrame poses, and prevents double-click/stale/export races", async () => {
    const result = await page!.run<{
      syncCalls: number;
      maxConcurrent: number;
      rendersWhileAddBlocked: number;
      rendersWhilePinBlocked: number;
      rendersWhileSplitBlocked: number;
      addedCountAt15: number;
      addedKey: { t: number; p: number[]; l: number[]; fov: number } | null;
      pinnedKey: { t: number; p: number[]; l: number[]; fov: number } | null;
      splitShots: number[];
      cutKey: { t: number; p: number[]; l: number[]; fov: number } | null;
      staleInserted: boolean;
      cancelStatus: string;
      cancelledInserted: boolean;
    }>("testDrawnViewSerializesBehindQueueFrameAndHandlesRaces()");

    expect(result.syncCalls).toBe(0);
    expect(result.maxConcurrent).toBe(1);
    expect(result.rendersWhileAddBlocked).toBe(0);
    expect(result.rendersWhilePinBlocked).toBe(0);
    expect(result.rendersWhileSplitBlocked).toBe(0);
    expect(result.addedCountAt15).toBe(1);
    expect(result.addedKey).toEqual({
      t: 1.5,
      p: [13, 3.5, 8],
      l: [1.5, 1.25, -1],
      fov: 41,
    });
    expect(result.pinnedKey).toEqual({
      t: 2.5,
      p: [1, 2, 3],
      l: [0, 1, 0],
      fov: 44,
    });
    expect(result.splitShots).toEqual([0, 3.5]);
    expect(result.cutKey).toEqual({
      t: 3.5,
      p: [17, 3.5, 8],
      l: [3.5, 1.25, -1],
      fov: 49,
    });
    expect(result.staleInserted).toBe(false);
    expect(result.cancelStatus).toContain("clip export");
    expect(result.cancelledInserted).toBe(false);
  }, 45_000);
});
