import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EventEmitter, once } from "node:events";
import {
  cpSync,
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

import { createActivity } from "../src/activity.mjs";
import { renderAudio, stopAudioProcesses } from "../src/audio-process.mjs";
import { openFilm, STUDIO } from "../src/film.mjs";
import { oggPeaksAsync } from "../src/sound.mjs";
import { runFfmpeg } from "../src/voice.mjs";
import { wrapPcm16ToWav } from "../src/voice-playground-genvoice.mjs";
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
      () => done(new Error(`Timed out waiting for ${target} (${wantExists ? "create" : "delete"})`)),
      { once: true },
    );
    if (existsSync(target) === wantExists) done();
  });
};

const makeToneWav = (seconds = 1) => {
  const sr = 48000;
  const pcm = Buffer.alloc(Math.round(seconds * sr) * 2);
  for (let i = 0; i < pcm.length / 2; i++) {
    pcm.writeInt16LE(Math.round(2800 * Math.sin((2 * Math.PI * 330 * i) / sr)), 2 * i);
  }
  return wrapPcm16ToWav(pcm, sr);
};

async function openWave7BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave7-browser.ts");
  const appDir = join(import.meta.dir, "../app");
  const [built, worklet] = await Promise.all([
    Bun.build({
      entrypoints: [entry],
      target: "browser",
      plugins: [
        {
          name: "wave7-film-stubs",
          setup(build) {
            build.onResolve({ filter: /brickwall\.worklet\.ts\?worker&url$/ }, () => ({
              path: "brickwall-worklet",
              namespace: "wave7-worklet",
            }));
            build.onLoad({ filter: /.*/, namespace: "wave7-worklet" }, () => ({
              contents: 'export default "/brickwall.worklet.js";',
              loader: "js",
            }));
            build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
              path: args.path,
              namespace: "wave7-url",
            }));
            build.onLoad({ filter: /.*/, namespace: "wave7-url" }, () => ({
              contents: 'export default "data:text/javascript,";',
              loader: "js",
            }));
            build.onResolve({ filter: /\?worker$/ }, (args) => ({
              path: args.path,
              namespace: "wave7-worker",
            }));
            build.onLoad({ filter: /.*/, namespace: "wave7-worker" }, () => ({
              contents:
                "export default class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };",
              loader: "js",
            }));
            build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
              path: args.path,
              namespace: "wave7-stub",
            }));
            build.onLoad({ filter: /^film\/edit$/, namespace: "wave7-stub" }, () => ({
              contents:
                "export const EDIT = { cam: [], voice: {}, text: {}, beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
              loader: "js",
            }));
            build.onLoad({ filter: /^film\/scene$/, namespace: "wave7-stub" }, () => ({
              contents:
                "export const DURATION = 4; export const SHOTS = [{ t: 0, name: 's0', shutter: 0.5 }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave7BuildScene(...args);",
              loader: "js",
            }));
          },
        },
      ],
    }),
    Bun.build({ entrypoints: [join(appDir, "sound/brickwall.worklet.ts")], target: "browser" }),
  ]);
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const toneWav = makeToneWav(1.5);
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/brickwall.worklet.js") {
        return new Response(worklet.outputs[0], { headers: { "content-type": "text/javascript" } });
      }
      if (path === "/api/mix.wav" || path === "/api/sfx/tone.wav") {
        return new Response(toneWav, { headers: { "content-type": "audio/wav" } });
      }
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

describe("Wave-7 browser render/audio pipeline fixes (#232-1, #232-2, #232-3, #232-6)", () => {
  let page: Awaited<ReturnType<typeof openWave7BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave7BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("renderFilm aborts spatial scene immediately & meter defers loudness across ClipExport", async () => {
    const result = await page!.run<{
      watchEvents: boolean[];
      abortedResult: unknown;
      spatialContextLostAfterAbort: boolean;
      spatialCanvasAfterAbort: [number, number] | null;
      sampledFrames: number;
      statusWhilePlaying: string;
      statusWhenExportPausesPlayback: string;
      buildsDuringExportPause: number;
      statusRightAfterExportEnds: string;
    }>("testBug1LoudnessAbortAndClipExportWatch()");

    expect(result.abortedResult).toBeNull();
    expect(result.spatialContextLostAfterAbort).toBe(true);
    expect(result.spatialCanvasAfterAbort).toEqual([1, 1]);
    expect(result.sampledFrames).toBe(1);
    expect(result.statusWhilePlaying).toBe("deferred");
    expect(result.statusWhenExportPausesPlayback).toBe("deferred");
    expect(result.buildsDuringExportPause).toBe(0);
    expect(result.watchEvents).toEqual([true, false]);
    expect(result.statusRightAfterExportEnds).toBe("measuring");
  }, 45_000);

  test("capture.ts & renderFilmFrame bail cleanly while S.clipExporting is true and resume after", async () => {
    const result = await page!.run<{
      pxDuring: unknown;
      urlDuring: unknown;
      readCalledDuring: boolean;
      callsDuringExport: number;
      hasPxAfter: boolean;
      callsAfterExport: number;
    }>("testBug2CaptureAndRenderFilmFrameBailDuringExport()");

    expect(result.pxDuring).toBeNull();
    expect(result.urlDuring).toBeNull();
    expect(result.readCalledDuring).toBe(false);
    expect(result.callsDuringExport).toBe(0);
    expect(result.hasPxAfter).toBe(true);
    expect(result.callsAfterExport).toBeGreaterThan(0);
  }, 45_000);

  test("disposeFinal & motionBlur toggle abort mid-shutter safely, defer GPU teardown, and shrink failed final canvas", async () => {
    const result = await page!.run<{
      finalIdleImmediately: boolean;
      contextAliveWhileInFlight: boolean;
      contextLostAfterInFlightDone: boolean;
      shutterHiddenAfterFinalDispose: boolean;
      finalSubCallsAfterDispose: number;
      shutterHiddenAfterBlurOff: boolean;
      mainSubCallsAfterBlurOff: number;
      buildThrew: boolean;
      failedCanvasSize: [number, number] | null;
      replacementCanvasSize: [number, number];
    }>("testBug3ShutterDisposeRaceAndFailedBuildShrink()");

    expect(result.finalIdleImmediately).toBe(true);
    expect(result.contextAliveWhileInFlight).toBe(true);
    expect(result.contextLostAfterInFlightDone).toBe(true);
    expect(result.shutterHiddenAfterFinalDispose).toBe(true);
    expect(result.finalSubCallsAfterDispose).toBe(1);
    expect(result.shutterHiddenAfterBlurOff).toBe(true);
    expect(result.mainSubCallsAfterBlurOff).toBe(1);
    expect(result.buildThrew).toBe(true);
    expect(result.failedCanvasSize).toEqual([1, 1]);
    expect(result.replacementCanvasSize).toEqual([1, 1]);
  }, 45_000);

  test("renderAudioSpan drops temporary decoded buffers and honors AbortSignal without spatial targets", async () => {
    const result = await page!.run<{
      firstFrames: number;
      secondFrames: number;
      mixFetchesAfterFirst: number;
      mixFetchesAfterSecond: number;
      sfxFetchesAfterFirst: number;
      sfxFetchesAfterSecond: number;
      preAbortedResult: unknown;
      fetchesDuringPreAbort: number;
      midAbortedResult: unknown;
      offlineCtxCreatedAfterMidAbort: number;
    }>("testBug6RenderAudioSpanCleanupAndAbort()");

    expect(result.firstFrames).toBe(24_000);
    expect(result.secondFrames).toBe(24_000);
    expect(result.mixFetchesAfterFirst).toBe(1);
    expect(result.mixFetchesAfterSecond).toBe(2);
    expect(result.sfxFetchesAfterFirst).toBe(1);
    expect(result.sfxFetchesAfterSecond).toBe(2);
    expect(result.preAbortedResult).toBeNull();
    expect(result.fetchesDuringPreAbort).toBe(0);
    expect(result.midAbortedResult).toBeNull();
    expect(result.offlineCtxCreatedAfterMidAbort).toBe(0);
  }, 45_000);
});

describe("Wave-7 server & child-process fixes (#232-4, #232-5)", () => {
  test("remix & make_lite handle spawn error and failed remix cleans .new.wav and recovers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave7-film-"));
    let film: ReturnType<typeof openFilm> | null = null;
    const origLog = console.log;
    try {
      cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "src/timeline"), { recursive: true });
      mkdirSync(join(dir, "renders/live"), { recursive: true });
      const audio = join(dir, "src/timeline/audio.json");
      writeFileSync(audio, '{"gain": 1}\n');
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { sound: ["sound.py", "src/timeline/audio.json"] } }),
      );
      writeFileSync(join(dir, "make_lite.py"), "raise SystemExit(0)\n");
      const brokenVenv = join(
        dir,
        process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python",
      );
      mkdirSync(brokenVenv, { recursive: true });

      const logEvents = new EventEmitter();
      let sawMixErr = false;
      let sawLiteErr = false;
      console.log = (...args: unknown[]) => {
        const line = args.map(String).join(" ");
        if (line.startsWith("sound mix failed:")) sawMixErr = true;
        if (line.startsWith("make_lite.py failed:")) sawLiteErr = true;
        if (sawMixErr && sawLiteErr) logEvents.emit("both-spawn-errors");
      };

      const events = new EventEmitter();
      const send = (ev: string, data?: unknown) => events.emit(ev, data);
      film = openFilm(dir, { send, activity: createActivity(send) });
      const bothErrors = once(logEvents, "both-spawn-errors", {
        signal: AbortSignal.timeout(10_000),
      });
      film.start();
      await bothErrors;
      expect(sawMixErr).toBe(true);
      expect(sawLiteErr).toBe(true);
      film.stop();
      film = null;
      console.log = origLog;
      safeRm(join(dir, ".venv"));

      const failMarker = join(dir, "renders/live/fail-done.txt");
      writeFileSync(
        join(dir, "sound.py"),
        [
          "import pathlib, sys",
          "out = pathlib.Path(sys.argv[1])",
          'out.write_bytes(b"partial")',
          `pathlib.Path(${JSON.stringify(failMarker)}).write_text("ran")`,
          "sys.exit(1)",
        ].join("\n"),
      );
      film = openFilm(dir, { send, activity: createActivity(send) });
      const started = once(events, "sound-start", { signal: AbortSignal.timeout(10_000) });
      film.start();
      await started;
      await waitForPath(failMarker, true);
      await waitForPath(`${film.MIX}.new.wav`, false);
      expect(existsSync(`${film.MIX}.new.wav`)).toBe(false);

      writeFileSync(
        join(dir, "sound.py"),
        'import pathlib, sys\nout = pathlib.Path(sys.argv[1])\nout.write_bytes(b"ok")\nout.with_name("trials.json").write_text("{}")\n',
      );
      const recovered = once(events, "sound", { signal: AbortSignal.timeout(10_000) });
      writeFileSync(audio, '{"gain": 2}\n');
      await recovered;
      expect(existsSync(film.MIX)).toBe(true);
      expect(existsSync(`${film.MIX}.new.wav`)).toBe(false);
    } finally {
      console.log = origLog;
      film?.stop();
      safeRm(dir);
    }
  }, 30_000);

  test("smallSfx cleans .new.webm on failure and does not poison makingSmall lock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave7-sfx-"));
    let film: ReturnType<typeof openFilm> | null = null;
    try {
      cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "src/timeline"), { recursive: true });
      mkdirSync(join(dir, "sound/sfx"), { recursive: true });
      writeFileSync(join(dir, "src/timeline/audio.json"), '{"beds":[],"sfx":[]}\n');
      const sfxFile = join(dir, "sound/sfx/pop.wav");
      writeFileSync(sfxFile, "not-a-valid-wav");
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" },
        }),
      );
      const send = () => {};
      film = openFilm(dir, { send, activity: createActivity(send) });

      const failed = await film.smallSfx("pop");
      expect(failed).toBeNull();
      const orphan = join(film.WORK, "sfx_small/pop.webm.new.webm");
      expect(existsSync(orphan)).toBe(false);

      writeFileSync(sfxFile, makeToneWav(0.25));
      const retried = await film.smallSfx("pop");
      expect(retried).toBe(join(film.WORK, "sfx_small/pop.webm"));
      expect(existsSync(retried!)).toBe(true);
      expect(existsSync(orphan)).toBe(false);
    } finally {
      film?.stop();
      safeRm(dir);
    }
  }, 30_000);

  test("stopAudioProcesses kills active audio-process child and removes studio-processed temp dir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wave7-ap-"));
    try {
      const src = join(dir, "in.wav");
      writeFileSync(src, makeToneWav(0.1));
      const readyFile = join(dir, "ready.txt");
      const slowScript = join(dir, "slow.py");
      writeFileSync(
        slowScript,
        [
          "import pathlib, sys, time",
          "out = pathlib.Path(sys.argv[2])",
          'out.write_bytes(b"busy")',
          `pathlib.Path(${JSON.stringify(readyFile)}).write_text(str(out.parent))`,
          "time.sleep(30)",
        ].join("\n"),
      );
      const python = process.platform === "win32" ? "python" : "python3";
      const pending = renderAudio(
        src,
        { tag: "wave7-kill-test" },
        python,
        { scriptPath: slowScript },
      );

      await waitForPath(readyFile, true);
      const createdDir = readFileSync(readyFile, "utf8").trim();
      expect(createdDir.includes("studio-processed-")).toBe(true);
      expect(existsSync(createdDir)).toBe(true);

      stopAudioProcesses();
      let rejected = false;
      try {
        await pending;
      } catch {
        rejected = true;
      }
      expect(rejected).toBe(true);
      expect(existsSync(createdDir)).toBe(false);
    } finally {
      stopAudioProcesses();
      safeRm(dir);
    }
  }, 30_000);

  test("voice.mjs runFfmpeg does not deadlock on >4KB stderr and oggPeaksAsync fails cleanly", async () => {
    const ok = await runFfmpeg(
      ["-v", "debug", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "0.05", "-f", "null", "-"],
      10_000,
    );
    expect(ok).toBe(true);

    const missing = await oggPeaksAsync(join(tmpdir(), "definitely-missing-wave7.ogg"));
    expect(missing).toBeNull();
  }, 20_000);
});
