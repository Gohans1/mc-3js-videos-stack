import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runManagedChild } from "../perf/eval.mjs";
import {
  acquireChromeProfile,
  isPidAlive,
  removeDirRetry,
  sweepStaleEphemeralChromeDirs,
} from "../src/chrome-profile.mjs";
import { STUDIO } from "../src/film.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const safeRm = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {}
};

const waitForPath = (target: string, wantExists: boolean, timeoutMs = 10_000) => {
  if (existsSync(target) === wantExists) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs);
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      watcher.close();
      if (err) reject(err);
      else resolve();
    };
    const watcher = watch(dirname(target), () => {
      if (existsSync(target) === wantExists) done();
    });
    signal.addEventListener(
      "abort",
      () => done(new Error(`Timed out waiting for ${target}`)),
      { once: true },
    );
    if (existsSync(target) === wantExists) done();
  });
};

async function openWave8BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave8-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave8-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave8-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave8-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave8-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave8-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave8-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave8-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave8-stub" }, () => ({
            contents:
              "export const DURATION = 4; export const SHOTS = [{ t: 0, name: 's0' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave8BuildScene(...args);",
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

describe("Wave-8 browser render pipeline fixes (#278-1, #278-2, #278-3)", () => {
  let page: Awaited<ReturnType<typeof openWave8BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave8BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("gates render/final/still entry points during ClipExport and prevents overlapping exportStill races", async () => {
    const result = await page!.run<{
      gated: {
        mainDraws: number;
        finalBuilds: number;
        finalDraws: number;
        pickerCalls: number;
        renderCb: boolean;
        readCb: boolean;
        previewCb: boolean;
        finalCb: boolean;
        finalFlag: boolean;
        setFinalFeedback: string;
        exportStillFeedback: string;
      };
      overlap: {
        overlapBuilds: number;
        pickerCalls: number;
        savedBlobSizes: number[];
        overlapFeedback: string;
        rendererKindWhileP1Running: string;
        finalKindAfterP1: string;
        firstFinalLostAfterP1: boolean;
      };
    }>("testBug1ClipExportGatingAndStillOverlap()");

    expect(result.gated.mainDraws).toBe(0);
    expect(result.gated.finalBuilds).toBe(0);
    expect(result.gated.finalDraws).toBe(0);
    expect(result.gated.pickerCalls).toBe(0);
    expect(result.gated.renderCb).toBe(false);
    expect(result.gated.readCb).toBe(false);
    expect(result.gated.previewCb).toBe(false);
    expect(result.gated.finalCb).toBe(false);
    expect(result.gated.finalFlag).toBe(false);
    expect(result.gated.setFinalFeedback).toContain("clip export");
    expect(result.gated.exportStillFeedback).toContain("clip export");

    expect(result.overlap.overlapBuilds).toBe(1);
    expect(result.overlap.pickerCalls).toBe(1);
    expect(result.overlap.savedBlobSizes.length).toBe(1);
    expect(result.overlap.savedBlobSizes[0]).toBeGreaterThan(0);
    expect(result.overlap.overlapFeedback).toContain("already in progress");
    expect(result.overlap.rendererKindWhileP1Running).toBe("building");
    expect(result.overlap.finalKindAfterP1).toBe("idle");
    expect(result.overlap.firstFinalLostAfterP1).toBe(true);
  }, 45_000);

  test("clearPinnedAngle revokes blob URLs, stays idempotent, and leaves non-blob URLs unrevoked", async () => {
    const result = await page!.run<{
      pinnedStartsWithBlob: boolean;
      revokedIncludesPinned: boolean;
      slotAfterClear: unknown;
      revokedCountAfterFirstClear: number;
      revokedCountAfterIdempotent: number;
      slotAfterDataUrlClear: unknown;
      revokedCountAfterDataUrl: number;
      midExportSnapshotFeedback: string;
    }>("testBug2ClearPinnedAngleRevokesBlobUrl()");

    expect(result.pinnedStartsWithBlob).toBe(true);
    expect(result.revokedIncludesPinned).toBe(true);
    expect(result.slotAfterClear).toBeNull();
    expect(result.revokedCountAfterFirstClear).toBe(1);
    expect(result.revokedCountAfterIdempotent).toBe(1);
    expect(result.slotAfterDataUrlClear).toBeNull();
    expect(result.revokedCountAfterDataUrl).toBe(1);
    expect(result.midExportSnapshotFeedback).toContain("clip export");
  }, 45_000);

  test("makeAccumulator loses owned WebGL2 context and zeroes canvas on dispose and init error without hurting shared GL", async () => {
    const result = await page!.run<{
      ownBefore: { w: number; h: number; lost: boolean };
      ownAfter: { w: number; h: number; lost: boolean };
      sharedAfter: { w: number; h: number; lost: boolean };
      noFloat: { threw: boolean; w: number; h: number; lost: boolean };
      linkFail: {
        threw: boolean;
        w: number;
        h: number;
        lost: boolean;
        deletedPrograms: number;
        deletedShaders: number;
      };
    }>("testBug3AccumulatorDisposeAndInitErrorCleanup()");

    expect(result.ownBefore).toEqual({ w: 32, h: 16, lost: false });
    expect(result.ownAfter).toEqual({ w: 0, h: 0, lost: true });
    expect(result.sharedAfter).toEqual({ w: 32, h: 16, lost: false });
    expect(result.noFloat).toEqual({ threw: true, w: 0, h: 0, lost: true });
    expect(result.linkFail.threw).toBe(true);
    expect(result.linkFail.w).toBe(0);
    expect(result.linkFail.h).toBe(0);
    expect(result.linkFail.lost).toBe(true);
    expect(result.linkFail.deletedPrograms).toBeGreaterThanOrEqual(1);
    expect(result.linkFail.deletedShaders).toBeGreaterThanOrEqual(2);
  }, 45_000);
});

describe("Wave-8 process-tree & Chrome temp-dir fixes (#278-4, #278-5, #281-2, #281-3)", () => {
  test("runManagedChild kills child and grandchild process tree on timeout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave8-proc-"));
    const readyFile = join(dir, "grandchild.pid");
    const parentScript = join(dir, "parent.mjs");
    try {
      writeFileSync(
        parentScript,
        [
          'import { spawn } from "node:child_process";',
          'import { writeFileSync } from "node:fs";',
          'const grand = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
          `writeFileSync(${JSON.stringify(readyFile)}, String(grand.pid));`,
          "setInterval(() => {}, 1000);",
        ].join("\n"),
      );
      const outcome = runManagedChild(process.execPath, [parentScript], {
        cwd: dir,
        timeoutMs: 2500,
      }).then(
        () => null,
        (err) => err,
      );
      await waitForPath(readyFile, true);
      const grandchildPid = Number(readFileSync(readyFile, "utf8").trim());
      expect(grandchildPid).toBeGreaterThan(0);
      expect(isPidAlive(grandchildPid)).toBe(true);

      const err = await outcome;
      const errMsg = err instanceof Error ? err.message : String(err ?? "");
      expect(errMsg).toContain("timed out");
      expect(isPidAlive(grandchildPid)).toBe(false);
    } finally {
      safeRm(dir);
    }
  }, 20_000);

  test("framecheck.mjs decodes and reports cleanly with managed ffmpeg lifecycle", () => {
    const dir = mkdtempSync(join(tmpdir(), "wave8-fc-"));
    try {
      mkdirSync(join(dir, "renders"), { recursive: true });
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "wave8-fc", "live-studio": {} }));
      writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 1;\n");
      const clip = join(dir, "renders/clip.mp4");
      const mk = spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x4080c0:s=64x64:d=0.25",
          "-r",
          "24",
          "-pix_fmt",
          "yuv420p",
          clip,
        ],
        { windowsHide: true, encoding: "utf8", timeout: 15_000 },
      );
      expect(mk.status).toBe(0);

      const fc = spawnSync(
        process.execPath,
        [join(STUDIO, "framecheck.mjs"), "renders/clip.mp4", "--json"],
        {
          cwd: dir,
          env: { ...process.env, LIVE_PROJECT: dir },
          encoding: "utf8",
          windowsHide: true,
          timeout: 30_000,
        },
      );
      expect(fc.status).toBe(0);
      const report = JSON.parse(fc.stdout);
      expect(report.source.frames).toBeGreaterThanOrEqual(5);
      expect(Array.isArray(report.findings)).toBe(true);
    } finally {
      safeRm(dir);
    }
  }, 30_000);

  test("sweepStaleEphemeralChromeDirs & acquireChromeProfile reap dead-PID temp dirs and retry EBUSY/EPERM", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "wave8-chrome-tmp-"));
    const cacheRoot = mkdtempSync(join(tmpdir(), "wave8-chrome-cache-"));
    try {
      const deadRender = join(tempDir, "live_render_999991_abc");
      const deadCache = join(tempDir, "live_chrome_cache_999992_def");
      const liveRender = join(tempDir, `live_render_${process.pid}_live`);
      const liveCache = join(tempDir, `live_chrome_cache_${process.pid}_live`);
      const unrelated = join(tempDir, "other_tool_999991_keep");
      for (const d of [deadRender, deadCache, liveRender, liveCache, unrelated]) {
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "lock.dat"), "x");
      }

      const swept = sweepStaleEphemeralChromeDirs(tempDir, {
        isAlive: (pid: number) => pid === process.pid,
      });
      expect(swept.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
        "live_chrome_cache_999992_def",
        "live_render_999991_abc",
      ]);
      expect(existsSync(deadRender)).toBe(false);
      expect(existsSync(deadCache)).toBe(false);
      expect(existsSync(liveRender)).toBe(true);
      expect(existsSync(liveCache)).toBe(true);
      expect(existsSync(unrelated)).toBe(true);

      const deadOnAcquire = join(tempDir, "live_render_999993_acq");
      mkdirSync(deadOnAcquire, { recursive: true });
      const prof = acquireChromeProfile(null, {
        cacheRoot,
        tempDir,
        isAlive: (pid: number) => pid === process.pid,
      });
      expect(existsSync(deadOnAcquire)).toBe(false);
      expect(prof.diskCacheDir && existsSync(prof.diskCacheDir)).toBe(true);

      const deadOnRelease = join(tempDir, "live_chrome_cache_999994_rel");
      mkdirSync(deadOnRelease, { recursive: true });
      const cacheDir = prof.diskCacheDir!;
      prof.release();
      expect(existsSync(cacheDir)).toBe(false);
      expect(existsSync(deadOnRelease)).toBe(false);

      let ebusyCalls = 0;
      let ebusySleeps = 0;
      const recovered = removeDirRetry("fake-busy-dir", {
        attempts: 4,
        delayMs: 40,
        remove: () => {
          ebusyCalls++;
          if (ebusyCalls < 3) {
            const err = new Error("busy") as NodeJS.ErrnoException;
            err.code = "EBUSY";
            throw err;
          }
        },
        sleep: () => {
          ebusySleeps++;
        },
      });
      expect(recovered).toBe(true);
      expect(ebusyCalls).toBe(3);
      expect(ebusySleeps).toBe(2);

      let epermCalls = 0;
      let epermSleeps = 0;
      const exhausted = removeDirRetry("fake-locked-dir", {
        attempts: 4,
        delayMs: 40,
        remove: () => {
          epermCalls++;
          const err = new Error("perm") as NodeJS.ErrnoException;
          err.code = "EPERM";
          throw err;
        },
        sleep: () => {
          epermSleeps++;
        },
      });
      expect(exhausted).toBe(false);
      expect(epermCalls).toBe(4);
      expect(epermSleeps).toBe(3);

      let nonRetryCalls = 0;
      let nonRetrySleeps = 0;
      const nonRetry = removeDirRetry("fake-err-dir", {
        attempts: 4,
        delayMs: 40,
        remove: () => {
          nonRetryCalls++;
          const err = new Error("eacces") as NodeJS.ErrnoException;
          err.code = "EACCES";
          throw err;
        },
        sleep: () => {
          nonRetrySleeps++;
        },
      });
      expect(nonRetry).toBe(false);
      expect(nonRetryCalls).toBe(1);
      expect(nonRetrySleeps).toBe(0);
    } finally {
      safeRm(tempDir);
      safeRm(cacheRoot);
    }
  });
});
