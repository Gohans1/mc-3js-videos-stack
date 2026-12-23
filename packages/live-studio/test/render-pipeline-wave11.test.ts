import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchBrowser } from "../perf/cdp.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

async function openWave11BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave11-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave11-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave11-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave11-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /\?worker$/ }, (args) => ({
            path: args.path,
            namespace: "wave11-worker",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave11-worker" }, () => ({
            contents:
              "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave11-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave11-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], shots: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave11-stub" }, () => ({
            contents:
              "export const DURATION = 6; export const SHOTS = [{ id: 's0', t: 0, name: 'Intro' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (c, w, h, d) => { if (typeof window.__wave11BuildScene === 'function') return window.__wave11BuildScene(c, w, h, d); throw new Error('unexpected buildScene'); };",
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

function buildStubChromeExecutable(dir: string) {
  const src = join(dir, "stub-chrome.mjs");
  const out = join(dir, process.platform === "win32" ? "stub-chrome.exe" : "stub-chrome");
  writeFileSync(
    src,
    [
      'import { writeFileSync } from "node:fs";',
      'const arg = process.argv.find((a) => a.startsWith("--user-data-dir=")) ?? "";',
      "if (process.env.WAVE11_READY_FILE) {",
      "  writeFileSync(",
      "    process.env.WAVE11_READY_FILE,",
      '    JSON.stringify({ pid: process.pid, profileDir: arg.slice("--user-data-dir=".length) }),',
      "  );",
      "}",
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );
  const compiled = Bun.spawnSync({
    cmd: [process.execPath, "build", "--compile", src, "--outfile", out],
    stdout: "pipe",
    stderr: "pipe",
  });
  if (compiled.exitCode !== 0) {
    throw new Error(`Failed to build stub chrome: ${compiled.stderr.toString()}`);
  }
  return out;
}

function runStartupSignalProbe(stubExe: string, workDir: string, signalName: "SIGINT" | "SIGTERM") {
  const lockPath = join(workDir, `gpu-${signalName}.lock`);
  const readyFile = join(workDir, `ready-${signalName}.json`);
  const probeScript = join(workDir, `probe-${signalName}.mjs`);
  const cdpUrl = new URL("../perf/cdp.mjs", import.meta.url).href;
  writeFileSync(
    probeScript,
    [
      'import { existsSync, readdirSync, readFileSync } from "node:fs";',
      'import { tmpdir } from "node:os";',
      'import { join } from "node:path";',
      `const { launchBrowser } = await import(${JSON.stringify(cdpUrl)});`,
      `void launchBrowser(${JSON.stringify(stubExe)}, { bypassGpuLock: false }).catch(() => {});`,
      `const readyPath = ${JSON.stringify(readyFile)};`,
      "const deadline = Date.now() + 8000;",
      "while (Date.now() < deadline && !existsSync(readyPath)) {",
      "  await Bun.sleep(15);",
      "}",
      'const info = JSON.parse(readFileSync(readyPath, "utf8"));',
      'console.log(JSON.stringify({ childPid: info.pid, profileDir: info.profileDir, lockExistsBefore: existsSync(process.env.LIVE_GPU_LOCK), profileExistsBefore: existsSync(info.profileDir), dirPrefixOk: readdirSync(tmpdir()).some((n) => join(tmpdir(), n) === info.profileDir) }));',
      `process.emit(${JSON.stringify(signalName)});`,
    ].join("\n"),
  );
  const proc = Bun.spawnSync({
    cmd: [process.execPath, "run", probeScript],
    env: { ...process.env, LIVE_GPU_LOCK: lockPath, WAVE11_READY_FILE: readyFile },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = proc.stdout.toString().trim();
  const firstJsonLine = stdout.split(/\r?\n/).find((line) => line.startsWith("{")) ?? "";
  const parsed = JSON.parse(firstJsonLine) as {
    childPid: number;
    profileDir: string;
    lockExistsBefore: boolean;
    profileExistsBefore: boolean;
    dirPrefixOk: boolean;
  };
  let childAliveAfter = false;
  if (parsed.childPid > 0) {
    try {
      process.kill(parsed.childPid, 0);
      childAliveAfter = true;
    } catch {
      childAliveAfter = false;
    }
  }
  return {
    exitCode: proc.exitCode,
    ...parsed,
    childAliveAfter,
    profileExistsAfter: existsSync(parsed.profileDir),
    lockExistsAfter: existsSync(lockPath),
  };
}

describe("Wave-11 render pipeline fixes (#434)", () => {
  let page: Awaited<ReturnType<typeof openWave11BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave11BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("serializes precompileFirstFrame inside queueFrame with render()", async () => {
    const result = await page!.run<{
      eventsBeforeGate1: string[];
      composerBeforeGate1: number;
      composerAfterPhaseA: number;
      firstCompileTargetMatched: boolean;
      eventsDuringCompile2: string[];
      finalEvents: string[];
      composerAfterPhaseB: number;
      secondRenderTargetNull: boolean;
      finalTargetNull: boolean;
      compiled: string[][];
    }>("testPrecompileFirstFrameSerializedWithRender()");

    expect(result.eventsBeforeGate1).toEqual(["frame-start:0"]);
    expect(result.composerBeforeGate1).toBe(0);
    expect(result.compiled).toEqual([["shown"], ["shown"], ["shown"]]);
    expect(result.composerAfterPhaseA).toBe(1);
    expect(result.firstCompileTargetMatched).toBe(true);
    expect(result.eventsDuringCompile2).toEqual([
      "frame-start:0",
      "composer:1",
      "frame-end:0",
      "frame-start:0",
      "frame-end:0",
      "compile-start:1",
      "compile-end:1",
      "frame-start:0.25",
      "frame-end:0.25",
      "compile-start:2",
    ]);
    expect(result.finalEvents).toEqual([
      "frame-start:0",
      "composer:1",
      "frame-end:0",
      "frame-start:0",
      "frame-end:0",
      "compile-start:1",
      "compile-end:1",
      "frame-start:0.25",
      "frame-end:0.25",
      "compile-start:2",
      "compile-end:2",
      "frame-start:0.5",
      "composer:2",
      "frame-end:0.5",
    ]);
    expect(result.composerAfterPhaseB).toBe(2);
    expect(result.secondRenderTargetNull).toBe(true);
    expect(result.finalTargetNull).toBe(true);
  }, 45_000);

  test("still export copies S.el.final synchronously inside queueFrame and encodes isolated 2D snapshot", async () => {
    const result = await page!.run<{
      toBlobCanvasIsFinal: boolean;
      toBlobSize: [number, number];
      decodedSize: [number, number];
      centerPixel: number[];
      snapshotFreed: boolean;
      oldFinalShrunk: boolean;
      oldFinalContextLost: boolean;
    }>("testStillExportIsolatedFromDrawFinalAndDisposeFinal()");

    expect(result.toBlobCanvasIsFinal).toBe(false);
    expect(result.toBlobSize).toEqual([64, 48]);
    expect(result.decodedSize).toEqual([64, 48]);
    expect(result.centerPixel).toEqual([255, 0, 255, 255]);
    expect(result.snapshotFreed).toBe(true);
    expect(result.oldFinalShrunk).toBe(true);
    expect(result.oldFinalContextLost).toBe(true);
  }, 45_000);

  test("failed buildAudioScene loses WebGL2 context before shrinking canvas", async () => {
    const result = await page!.run<{
      requiredErr: string;
      requiredContextLost: boolean;
      requiredCanvasSize: [number, number];
      fallbackReturnedUndefined: boolean;
      fallbackContextLost: boolean;
      fallbackCanvasSize: [number, number];
    }>("testFailedBuildAudioSceneLosesWebGLContext()");

    expect(result.requiredErr).toContain("spatial scene asset failed");
    expect(result.requiredContextLost).toBe(true);
    expect(result.requiredCanvasSize).toEqual([1, 1]);
    expect(result.fallbackReturnedUndefined).toBe(true);
    expect(result.fallbackContextLost).toBe(true);
    expect(result.fallbackCanvasSize).toEqual([1, 1]);
  }, 45_000);

  test("withOpenFilm disposal guard blocks post-dispose layer/iframe allocation and rendering", async () => {
    const result = await page!.run<{
      callsAfterDispose: number;
      catalogFetchesAfterB: number;
      catalogFetchesDuringC: number;
      leakedIframes: number;
      inspectALen: number;
      inspectBLen: number;
      inspectCLen: number;
    }>("testWithOpenFilmDisposalGuard()");

    expect(result.callsAfterDispose).toBe(0);
    expect(result.catalogFetchesAfterB).toBe(0);
    expect(result.catalogFetchesDuringC).toBe(1);
    expect(result.leakedIframes).toBe(0);
    expect(result.inspectALen).toBe(0);
    expect(result.inspectBLen).toBe(0);
    expect(result.inspectCLen).toBe(0);
  }, 45_000);

  test("S.clipExporting gates setPlaying(true), togglePlay(), and shuttleOn() while allowing pause", async () => {
    const result = await page!.run<{
      afterSetPlaying: { playing: boolean; storePlaying: boolean; shuttle: number };
      afterTogglePlay: { playing: boolean; storePlaying: boolean; shuttle: number };
      afterShuttleFwd: { playing: boolean; storePlaying: boolean; shuttle: number };
      afterShuttleBack: { playing: boolean; storePlaying: boolean; shuttle: number };
      playCallsWhileBlocked: number;
      startedNormally: { playing: boolean; storePlaying: boolean };
      pausedWhileExporting: { playing: boolean; storePlaying: boolean; shuttle: number };
    }>("testClipExportGatesPlaybackAndShuttle()");

    expect(result.afterSetPlaying).toEqual({ playing: false, storePlaying: false, shuttle: 0 });
    expect(result.afterTogglePlay).toEqual({ playing: false, storePlaying: false, shuttle: 0 });
    expect(result.afterShuttleFwd).toEqual({ playing: false, storePlaying: false, shuttle: 0 });
    expect(result.afterShuttleBack).toEqual({ playing: false, storePlaying: false, shuttle: 0 });
    expect(result.playCallsWhileBlocked).toBe(0);
    expect(result.startedNormally).toEqual({ playing: true, storePlaying: true });
    expect(result.pausedWhileExporting).toEqual({ playing: false, storePlaying: false, shuttle: 0 });
  }, 45_000);

  test("launchBrowser cleans up child process, temp profile, GPU lock, and signal listeners on startup interrupt or error", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "wave11-cdp-sig-"));
    try {
      const stubExe = buildStubChromeExecutable(workDir);
      const sigInt = runStartupSignalProbe(stubExe, workDir, "SIGINT");
      expect(sigInt.lockExistsBefore).toBe(true);
      expect(sigInt.profileExistsBefore).toBe(true);
      expect(sigInt.dirPrefixOk).toBe(true);
      expect(sigInt.exitCode).toBe(130);
      expect(sigInt.childAliveAfter).toBe(false);
      expect(sigInt.profileExistsAfter).toBe(false);
      expect(sigInt.lockExistsAfter).toBe(false);

      const sigTerm = runStartupSignalProbe(stubExe, workDir, "SIGTERM");
      expect(sigTerm.lockExistsBefore).toBe(true);
      expect(sigTerm.profileExistsBefore).toBe(true);
      expect(sigTerm.exitCode).toBe(143);
      expect(sigTerm.childAliveAfter).toBe(false);
      expect(sigTerm.profileExistsAfter).toBe(false);
      expect(sigTerm.lockExistsAfter).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }

    const lockHost = mkdtempSync(join(tmpdir(), "wave11-cdp-err-"));
    const lockPath = join(lockHost, "gpu.lock");
    const prevLockEnv = process.env.LIVE_GPU_LOCK;
    process.env.LIVE_GPU_LOCK = lockPath;
    const beforeExit = process.listenerCount("exit");
    const beforeInt = process.listenerCount("SIGINT");
    const beforeTerm = process.listenerCount("SIGTERM");
    const beforeDirs = new Set(
      readdirSync(tmpdir()).filter((name) => name.startsWith("live-perf-cdp-")),
    );
    try {
      let caught: unknown = null;
      try {
        await launchBrowser(join(lockHost, "missing-chrome.exe"), { bypassGpuLock: false });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(process.listenerCount("exit")).toBe(beforeExit);
      expect(process.listenerCount("SIGINT")).toBe(beforeInt);
      expect(process.listenerCount("SIGTERM")).toBe(beforeTerm);
      expect(existsSync(lockPath)).toBe(false);
      const leaked = readdirSync(tmpdir()).filter(
        (name) => name.startsWith("live-perf-cdp-") && !beforeDirs.has(name),
      );
      expect(leaked).toEqual([]);
    } finally {
      if (prevLockEnv === undefined) delete process.env.LIVE_GPU_LOCK;
      else process.env.LIVE_GPU_LOCK = prevLockEnv;
      rmSync(lockHost, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }, 30_000);
});
