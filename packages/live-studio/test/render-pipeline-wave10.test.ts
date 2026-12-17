import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchBrowser } from "../perf/cdp.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

async function openWave10BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave10-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave10-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave10-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave10-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave10-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave10-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave10-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave10-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], shots: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave10-stub" }, () => ({
            contents:
              "export const DURATION = 6; export const SHOTS = [{ id: 's0', t: 0, name: 'Intro' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (c, w, h, d) => { if (typeof window.__wave10BuildScene === 'function') return window.__wave10BuildScene(c, w, h, d); throw new Error('unexpected buildScene'); };",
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

describe("Wave-10 render pipeline fixes (#390 context-loss guard, failed buildFinal cleanup, CDP spawn error)", () => {
  let page: Awaited<ReturnType<typeof openWave10BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave10BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("ignores intentional disposal webglcontextlost, guards stale prevCanvas, and preserves unexpected context-loss reporting", async () => {
    const result = await page!.run<{
      firstFinalContextLost: boolean;
      firstFinalDefaultPrevented: boolean;
      staleManualDefaultPrevented: boolean;
      errorAfterDisposeAndRebuild: string | null;
      secondStillReadyAfterStale: boolean;
      guardedAgainstExternalSwap: boolean;
      previewContextLostAfterRelease: boolean;
      previewLostCalls: number;
      previewPagehideDefaultPrevented: boolean;
      errorAfterPagehideRelease: string | null;
      unexpectedPreviewFired: boolean;
      unexpectedPreviewDefaultPrevented: boolean;
      unexpectedPreviewLostCalls: number;
      unexpectedPreviewError: string | null;
      unexpectedFinalFired: boolean;
      unexpectedFinalDefaultPrevented: boolean;
      unexpectedFinalError: string | null;
      finalKindAfterUnexpectedLoss: string;
    }>("testIntentionalTeardownAndUnexpectedContextLoss()");

    expect(result.firstFinalContextLost).toBe(true);
    expect(result.firstFinalDefaultPrevented).toBe(false);
    expect(result.staleManualDefaultPrevented).toBe(false);
    expect(result.errorAfterDisposeAndRebuild).toBeNull();
    expect(result.secondStillReadyAfterStale).toBe(true);
    expect(result.guardedAgainstExternalSwap).toBe(true);

    expect(result.previewContextLostAfterRelease).toBe(true);
    expect(result.previewLostCalls).toBe(0);
    expect(result.previewPagehideDefaultPrevented).toBe(false);
    expect(result.errorAfterPagehideRelease).toBeNull();

    expect(result.unexpectedPreviewFired).toBe(true);
    expect(result.unexpectedPreviewDefaultPrevented).toBe(true);
    expect(result.unexpectedPreviewLostCalls).toBe(1);
    expect(result.unexpectedPreviewError).toContain("WebGL context lost (preview)");

    expect(result.unexpectedFinalFired).toBe(true);
    expect(result.unexpectedFinalDefaultPrevented).toBe(true);
    expect(result.unexpectedFinalError).toContain("WebGL context lost (final)");
    expect(result.finalKindAfterUnexpectedLoss).toBe("idle");
  }, 45_000);

  test("failed buildFinal loses WebGL context on targetCanvas without false error overlay (normal and cancelled)", async () => {
    const result = await page!.run<{
      normalErr: string;
      normalContextLost: boolean;
      normalCanvasSize: [number, number] | null;
      normalCanvasReplaced: boolean;
      normalFinalKind: string;
      normalErrorOverlay: string | null;
      cancelErrName: string;
      cancelledContextLost: boolean;
      cancelledCanvasSize: [number, number] | null;
      cancelledErrorOverlay: string | null;
    }>("testFailedBuildFinalLosesWebGLContext()");

    expect(result.normalErr).toContain("HDRI asset load failed");
    expect(result.normalContextLost).toBe(true);
    expect(result.normalCanvasSize).toEqual([1, 1]);
    expect(result.normalCanvasReplaced).toBe(true);
    expect(result.normalFinalKind).toBe("idle");
    expect(result.normalErrorOverlay).toBeNull();

    expect(result.cancelErrName).toBe("AbortError");
    expect(result.cancelledContextLost).toBe(true);
    expect(result.cancelledCanvasSize).toEqual([1, 1]);
    expect(result.cancelledErrorOverlay).toBeNull();
  }, 45_000);

  test("launchBrowser rejects spawn error cleanly and cleans up temp userDataDir and GPU lock", async () => {
    const lockHost = mkdtempSync(join(tmpdir(), "wave10-cdp-lock-"));
    const lockPath = join(lockHost, "gpu.lock");
    const prevLockEnv = process.env.LIVE_GPU_LOCK;
    process.env.LIVE_GPU_LOCK = lockPath;

    const listCdpDirs = () =>
      new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("live-perf-cdp-")));
    const beforeDirs = listCdpDirs();
    const missingBinary = join(lockHost, "nonexistent-chrome-binary-wave10.exe");

    try {
      let caught: unknown = null;
      try {
        await launchBrowser(missingBinary, { bypassGpuLock: false });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toMatch(/Failed to launch Chrome|ENOENT/i);
      expect(existsSync(lockPath)).toBe(false);

      const afterDirs = listCdpDirs();
      const leakedDirs = [...afterDirs].filter((dir) => !beforeDirs.has(dir));
      expect(leakedDirs).toEqual([]);
    } finally {
      if (prevLockEnv === undefined) delete process.env.LIVE_GPU_LOCK;
      else process.env.LIVE_GPU_LOCK = prevLockEnv;
      rmSync(lockHost, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }, 20_000);
});
