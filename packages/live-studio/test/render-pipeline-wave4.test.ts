import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createCdpTransport } from "../perf/cdp.mjs";
import { STUDIO } from "../src/film.mjs";
import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";
import {
  decidePostAttemptAction,
  evaluateWatchdogTick,
  ORDER_CHECK_TIMEOUT_MS,
} from "../src/render-health.mjs";
import { runWithGpuRetries } from "../src/render-retry.mjs";
import { createSwiftShaderWebView, profileRemoved } from "./helpers/webview.mjs";
import { CHROME, NO_CHROME } from "./helpers/chrome.mjs";

const RENDER_CLI = join(STUDIO, "render.mjs");

const safeRm = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {}
};

async function openWave4WebglPage() {
  const entry = join(import.meta.dir, "gpu/wave3-webgl.tsx");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave4-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave4-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave4-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave4-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave4-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], voice: {}, text: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave4-stub" }, () => ({
            contents:
              "export const DURATION = 10; export const SHOTS = [{ t: 0, name: 's0' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave3BuildScene(...args);",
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
      const file = files.get(new URL(req.url).pathname);
      if (file) return new Response(file);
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
    profileDir: view.profileDir,
    run: <T,>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      view.close();
      server.stop(true);
    },
  };
}

describe("Wave-4 deadline, retry, and GPU lock races (#133-1)", () => {
  test("acquireGpuRenderLock aborts promptly when isStopped fires while waiting and cleans its ticket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave4-lock-abort-"));
    const lockPath = join(dir, "gpu.lock");
    const holder = await acquireGpuRenderLock({ lockPath, film: "holder", what: "clip" });
    try {
      let polls = 0;
      const t0 = Date.now();
      let errorMsg = "";
      try {
        await acquireGpuRenderLock({
          lockPath,
          film: "waiter",
          what: "stills",
          pollMs: 15,
          timeoutMs: 30_000,
          isStopped: () => ++polls > 2,
          log: () => {},
        });
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      expect(Date.now() - t0).toBeLessThan(2000);
      expect(errorMsg).toMatch(/aborted/i);
      const remainingTickets = readdirSync(`${lockPath}.queue`).filter((f) =>
        f.endsWith(".ticket"),
      );
      expect(remainingTickets).toEqual([]);
    } finally {
      holder.release();
      safeRm(dir);
    }
  });

  test("runWithGpuRetries releases acquired lock and skips runAttempt when isStopped flips during acquireLock", async () => {
    let stopped = false;
    let released = 0;
    let attemptCalls = 0;
    const res = await runWithGpuRetries({
      maxRetries: 2,
      isStopped: () => stopped,
      acquireLock: async () => {
        await Promise.resolve();
        stopped = true;
        return {
          release: () => {
            released++;
          },
        };
      },
      runAttempt: async () => {
        attemptCalls++;
        return { transientError: null, fatal: false };
      },
    });
    expect(released).toBe(1);
    expect(attemptCalls).toBe(0);
    expect(res.fatal).toBe(true);
  });

  test.skipIf(!!NO_CHROME)("render.mjs --minutes deadline firing while closing fails non-zero and skips partial ffmpeg concat", () => {
    const dir = mkdtempSync(join(tmpdir(), "wave4-deadline-closing-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "lab"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 35 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        "export const DURATION = 35; export const SHOTS_OUT = [{ t: 0 }]; export function buildScene() { return () => {}; }\n",
      );
      const clip = join(dir, "clip.mp4");
      spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=black:s=16x16:r=30:d=0.1", "-pix_fmt", "yuv420p", clip]);
      writeFileSync(
        join(dir, "lab/deadline-closing.ts"),
        `import { config, post } from "live-studio/lab";
(async () => {
  await config();
  await post("/chunk/0", new Uint8Array(${JSON.stringify([...readFileSync(clip)])}));
  await post("/recycle", "2");
})();
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: CHROME } }),
      );

      const res = spawnSync(
        "bun",
        [
          RENDER_CLI,
          "clip",
          "--entry",
          "lab/deadline-closing.ts",
          "--fresh-chrome-per-chunk",
          "--minutes",
          "0.01",
          "--retries",
          "0",
          "--fresh-cache",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 45_000,
          env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        },
      );
      expect(res.status, res.stdout + res.stderr).not.toBe(0);
      expect(res.stderr).toContain("render reached the --minutes 0.01 deadline");
      expect(existsSync(join(dir, "renders/draft_video.mp4"))).toBe(false);
    } finally {
      safeRm(dir);
    }
  }, 60_000);

  test("render.mjs --minutes does not run out while the job waits on gpu.lock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave4-deadline-lock-"));
    const lockPath = join(dir, "gpu.lock");
    const holder = spawn(process.execPath, ["-e", "await Bun.sleep(8000)"], { stdio: "ignore" });
    writeFileSync(lockPath, JSON.stringify({ pid: holder.pid, film: "other", what: "final" }));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        "export const DURATION = 1; export const SHOTS_OUT = [{ t: 0 }]; export function buildScene() { return () => {}; }\n",
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: process.execPath } }),
      );

      const res = spawnSync(
        "bun",
        [RENDER_CLI, "stills", "--at", "0.1", "--minutes", "0.02", "--retries", "0", "--fresh-cache"],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 45_000,
          env: {
            ...process.env,
            LIVE_PROJECT: dir,
            LIVE_GPU_LOCK: lockPath,
            LIVE_NO_GPU_LOCK: "",
            LIVE_CHROME_SWIFTSHADER: "",
          },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stdout + res.stderr).toContain("in the queue: rendering now");
    } finally {
      holder.kill();
      safeRm(dir);
    }
  }, 60_000);
});

describe("Wave-4 order check wall-clock deadline (#133-4)", () => {
  test("trips fatal after 2 minutes wall-clock even with continuous /alive heartbeats and does not trigger stuck retry", () => {
    const started = 1_000_000;
    const orderDeadline = started + ORDER_CHECK_TIMEOUT_MS;
    const finalPopsBudgetMs = 600_000;
    const finalPopsDeadline = started + finalPopsBudgetMs;

    const beforeDeadline = evaluateWatchdogTick({
      nowMs: started + 119_000,
      finalPopsPending: false,
      finalPopsDeadline,
      finalPopsBudgetMs,
      orderPending: true,
      orderDeadline,
      lastAlive: started + 118_000,
      quietSince: started + 118_000,
    });
    expect(beforeDeadline).toBeNull();

    const afterDeadlineWithHeartbeat = evaluateWatchdogTick({
      nowMs: started + 121_000,
      finalPopsPending: false,
      finalPopsDeadline,
      finalPopsBudgetMs,
      orderPending: true,
      orderDeadline,
      lastAlive: started + 120_500,
      quietSince: started + 120_500,
    });
    expect(afterDeadlineWithHeartbeat).toEqual({
      kind: "fatal",
      message:
        "ERROR order check exceeded 2 minutes: use --check order:<from s>,<to s> for a shorter stretch",
    });

    const clearedOrder = evaluateWatchdogTick({
      nowMs: started + 121_000,
      finalPopsPending: false,
      finalPopsDeadline,
      finalPopsBudgetMs,
      orderPending: false,
      orderDeadline,
      lastAlive: started + 120_500,
      quietSince: started + 120_500,
    });
    expect(clearedOrder).toBeNull();
  });
});

describe("Wave-4 split-view Free Camera exit & managed SwiftShader WebView (#133-2, #135-1, #132)", () => {
  test("exiting Free Camera in split view disposes S.finalRenderer, calls lookdev.dispose(), and WebView cleans its temp profile", async () => {
    const page = await openWave4WebglPage();
    const profileDir = page.profileDir;
    expect(existsSync(profileDir)).toBe(true);
    try {
      const result = await page.run<{
        readyBeforeExit: boolean;
        afterFreeExit: {
          idle: boolean;
          contextLost: boolean;
          canvasReplaced: boolean;
          lookdevDisposed: number;
          filmViewStillSplit: boolean;
        };
        keptWhenFinalEnabled: boolean;
        pendingCancelled: boolean;
        pendingLookdevDisposed: number;
      }>("testSplitExitAndLookdevDispose()");

      expect(result.readyBeforeExit).toBe(true);
      expect(result.afterFreeExit).toEqual({
        idle: true,
        contextLost: true,
        canvasReplaced: true,
        lookdevDisposed: 1,
        filmViewStillSplit: true,
      });
      expect(result.keptWhenFinalEnabled).toBe(true);
      expect(result.pendingCancelled).toBe(true);
      expect(result.pendingLookdevDisposed).toBe(1);
    } finally {
      page.close();
    }
    expect(await profileRemoved(profileDir)).toBe(true);
  }, 120_000);
});

describe("Wave-4 R1 review fixes: recycle deadline & CDP closed-WS transport (#151, #152)", () => {
  test("decidePostAttemptAction aborts with abort-deadline when recycleRequested and wall-clock deadline expired before timer", () => {
    expect(
      decidePostAttemptAction({
        recycleRequested: true,
        failed: false,
        transientError: null,
        attemptGpuCrash: null,
        sigStopped: false,
        deadlineExpired: true,
      }),
    ).toBe("abort-deadline");
    expect(
      decidePostAttemptAction({
        recycleRequested: true,
        failed: false,
        transientError: null,
        attemptGpuCrash: null,
        sigStopped: true,
        deadlineExpired: false,
      }),
    ).toBe("abort-signal");
    expect(
      decidePostAttemptAction({
        recycleRequested: true,
        failed: false,
        transientError: null,
        attemptGpuCrash: null,
        sigStopped: false,
        deadlineExpired: false,
      }),
    ).toBe("recycle");
    expect(
      decidePostAttemptAction({
        recycleRequested: false,
        failed: false,
        transientError: null,
        attemptGpuCrash: null,
        sigStopped: false,
        deadlineExpired: true,
      }),
    ).toBe("return");
  });

  test("createCdpTransport rejects immediately on already-closed WS, post-close calls, in-flight close, and ws.send throws", async () => {
    const makeFakeWs = (initialReadyState = 1, sendImpl?: (payload: string) => void) => {
      const target = new EventTarget();
      return {
        readyState: initialReadyState,
        addEventListener: target.addEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
        send: sendImpl ?? (() => {}),
      };
    };

    const alreadyClosed = makeFakeWs(3);
    const tClosed = createCdpTransport(alreadyClosed);
    await expect(tClosed.send("Page.enable")).rejects.toThrow(/closed/i);
    expect(tClosed.pending.size).toBe(0);

    const openWs = makeFakeWs(1);
    const tOpen = createCdpTransport(openWs);
    const inFlight = tOpen.send("Runtime.enable");
    expect(tOpen.pending.size).toBe(1);
    openWs.readyState = 3;
    openWs.dispatchEvent(new Event("close"));
    await expect(inFlight).rejects.toThrow(/closed/i);
    expect(tOpen.pending.size).toBe(0);
    await expect(tOpen.send("Network.enable")).rejects.toThrow(/closed/i);
    expect(tOpen.pending.size).toBe(0);

    const throwingWs = makeFakeWs(1, () => {
      throw new Error("socket write failed");
    });
    const tThrow = createCdpTransport(throwingWs);
    await expect(tThrow.send("Performance.enable")).rejects.toThrow(/socket write failed/);
    expect(tThrow.pending.size).toBe(0);
  });
});
