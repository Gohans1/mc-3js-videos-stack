import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { streamSSE } from "hono/streaming";

import { CameraLabEngine } from "../../camera-lab/src/engine/CameraLabEngine";
import { createApi } from "../src/api.mjs";
import { withSlot } from "../src/audio-process.mjs";
import { closeStaleTailscaleRoutes as liteCloseStale } from "../src/lite.mjs";
import { closeStaleTailscaleRoutes as liveCloseStale } from "../src/live.mjs";
import { createFilmWorker } from "../src/page-film-worker.mjs";
import { buildPage } from "../src/page.mjs";
import { closeStaleTailscaleRoutes } from "../src/tailscale-route.mjs";

const LIVE_BIN = join(import.meta.dir, "../src/live.mjs");
const tmpDirs: string[] = [];
const noop = () => {};

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

const isPidAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; }
  catch (err) { return (err as NodeJS.ErrnoException)?.code === "EPERM"; }
};

const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });

const makeFilmFixture = (prefix: string) => {
  const dir = makeTempDir(prefix);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "w19-film" }));
  return dir;
};

const makeStubApi = (
  root: string,
  opts: {
    events: Set<unknown>;
    cliRunner?: { subscribe: (...args: unknown[]) => unknown };
    setIntervalFn: (fn: () => void, ms: number) => number;
    clearIntervalFn: (id: number) => void;
    streamSSEFn: typeof streamSSE;
  },
) =>
  createApi(
    {
      PROJECT: root, NAME: "w19-api", PUBLIC: join(root, "public"), LITE: join(root, "lite"),
      ratio: () => "16:9", openfilm: null,
      edit: { read: () => ({}), write: () => ({}) }, notes: { read: () => ({ notes: [] }) },
    },
    {
      page: { dir: root, html: () => "<!doctype html><head></head>", error: () => null },
      events: opts.events, send: noop, lessons: { all: null, film: null },
      voiceLibrary: { voices: () => [], list: () => [] }, favorites: { read: () => ({}) },
      soundKit: { read: () => ({}), watch: () => noop }, voicePlayground: { close: noop },
      ports: { list: () => [] }, cliTemplates: { listWithWarning: () => ({ templates: [] }) },
      cliRunner: opts.cliRunner ?? { subscribe: () => null },
      setIntervalFn: opts.setIntervalFn, clearIntervalFn: opts.clearIntervalFn, streamSSEFn: opts.streamSSEFn,
    },
  );

describe("Wave-19 Fix 1: shared closeStaleTailscaleRoutes and live.mjs --stop stale-PID cleanup", () => {
  test("tailscale-route exports closeStaleTailscaleRoutes shared by live.mjs and lite.mjs and filters by info.port", async () => {
    expect(liveCloseStale).toBe(closeStaleTailscaleRoutes);
    expect(liteCloseStale).toBe(closeStaleTailscaleRoutes);
    const closed: number[] = [];
    const status = {
      Web: {
        "pc.tail1.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4321" } } },
        "pc.tail1.ts.net:8444": { Handlers: { "/": { Proxy: "http://127.0.0.1:5321" } } },
        "pc.tail1.ts.net:8445": { Handlers: { "/": { Proxy: "http://127.0.0.1:4321" } } },
      },
    };
    const result = await closeStaleTailscaleRoutes(
      { port: 4321, openedTailscalePorts: [8443, 8444, 8443, 8446] },
      { readStatus: async () => status, closeRouteFn: async (p: number) => { closed.push(p); return true; } },
    );
    expect(result).toEqual([8443]);
    expect(closed).toEqual([8443]);
    expect(await closeStaleTailscaleRoutes({ port: 4321, openedTailscalePorts: [] })).toEqual([]);
  }, 20_000);

  test("live.mjs --stop closes matching Tailscale routes on dead PID and reused non-studio PID before removing studio.json", async () => {
    const film = makeFilmFixture("studio-w19-live-stop-");
    const workDir = join(film, "renders/live");
    mkdirSync(workDir, { recursive: true });
    const studioJson = join(workDir, "studio.json");
    const logFile = join(film, "tailscale-calls.jsonl");
    const targetPort = await getFreePort();
    const otherPort = await getFreePort();
    const fakeBin = join(film, "fake-tailscale.mjs");
    writeFileSync(
      fakeBin,
      [
        `import { appendFileSync } from "node:fs";`,
        `const args = process.argv.slice(2);`,
        `appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");`,
        `if (args[0] === "serve" && args[1] === "status") {`,
        `  console.log(JSON.stringify({ Web: {`,
        `    "pc.tail1.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:${targetPort}" } } },`,
        `    "pc.tail1.ts.net:8444": { Handlers: { "/": { Proxy: "http://127.0.0.1:${otherPort}" } } },`,
        `    "pc.tail1.ts.net:8445": { Handlers: { "/": { Proxy: "http://127.0.0.1:${targetPort}" } } },`,
        `  } }));`,
        `}`,
        `process.exit(0);`,
      ].join("\n"),
    );

    const env = { ...process.env, LIVE_PROJECT: film, LIVE_TAILSCALE_BIN: fakeBin };
    const runStop = () =>
      spawnSync(process.execPath, [LIVE_BIN, String(targetPort), "--stop"], {
        cwd: film, env, encoding: "utf8", timeout: 15_000,
      });
    const parseCalls = () =>
      readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));

    const deadPid = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true }).pid;
    expect(Number.isInteger(deadPid) && deadPid > 0).toBe(true);
    writeFileSync(studioJson, JSON.stringify({ port: targetPort, project: film, pid: deadPid, openedTailscalePorts: [8443, 8444] }));
    const stopDead = runStop();
    expect(stopDead.status, stopDead.stderr).toBe(0);
    expect(existsSync(studioJson)).toBe(false);
    const deadCalls = parseCalls();
    expect(deadCalls).toContainEqual(["serve", "status", "--json"]);
    expect(deadCalls).toContainEqual(["serve", "--https=8443", "off"]);
    expect(deadCalls).not.toContainEqual(["serve", "--https=8444", "off"]);
    expect(deadCalls).not.toContainEqual(["serve", "--https=8445", "off"]);

    writeFileSync(logFile, "");
    const unrelated = spawn(process.execPath, ["-e", "await Bun.sleep(60000);"], { windowsHide: true, stdio: "ignore" });
    try {
      writeFileSync(studioJson, JSON.stringify({ port: targetPort, project: film, pid: unrelated.pid, openedTailscalePorts: [8443, 8444] }));
      const stopReused = runStop();
      expect(stopReused.status, stopReused.stderr).toBe(0);
      expect(existsSync(studioJson)).toBe(false);
      expect(isPidAlive(unrelated.pid!)).toBe(true);
      const reusedCalls = parseCalls();
      expect(reusedCalls).toContainEqual(["serve", "--https=8443", "off"]);
      expect(reusedCalls).not.toContainEqual(["serve", "--https=8444", "off"]);
    } finally {
      try { unrelated.kill("SIGKILL"); } catch {}
    }
  }, 20_000);
});

describe("Wave-19 Fix 2: SSE keepalive write failure cleanup on /api/events and /api/cli/runs/:id/stream", () => {
  test("/api/events resolves gone, clears interval, drops subscriber, and closes stream when keepalive write rejects without onAbort", async () => {
    const root = makeFilmFixture("studio-w19-sse-events-");
    const events = new Set<{ write: (data: string) => Promise<unknown> }>();
    let nextId = 1;
    const intervals = new Map<number, () => void>();
    const cleared: number[] = [];
    const registered = deferred<number>();

    const api = makeStubApi(root, {
      events,
      setIntervalFn: (fn) => { const id = nextId++; intervals.set(id, fn); registered.resolve(id); return id; },
      clearIntervalFn: (id) => { intervals.delete(id); cleared.push(id); },
      streamSSEFn: streamSSE,
    });

    const res = await api.request("/api/events?clientId=tab-1");
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(new TextDecoder().decode(first.value)).toContain("event: hello");

    const intervalId = await registered.promise;
    expect(events.size).toBe(1);
    const [liveStream] = [...events];
    liveStream!.write = () => Promise.reject(new Error("socket half-open"));
    intervals.get(intervalId)!();

    expect((await reader.read()).done).toBe(true);
    expect(events.size).toBe(0);
    expect(intervals.size).toBe(0);
    expect(cleared).toEqual([intervalId]);
  }, 20_000);

  test("/api/cli/runs/:id/stream stops keepalive interval, unsubscribes runner, and closes stream when keepalive write rejects without onAbort", async () => {
    const root = makeFilmFixture("studio-w19-sse-cli-");
    let nextId = 1;
    let unsubCalls = 0;
    const intervals = new Map<number, () => void>();
    const cleared: number[] = [];
    const registered = deferred<number>();
    let capturedStream: { write: (data: string) => Promise<unknown> } | null = null;

    const api = makeStubApi(root, {
      events: new Set(),
      cliRunner: { subscribe: (id: unknown) => (id === "run-1" ? () => { unsubCalls += 1; } : null) },
      setIntervalFn: (fn) => { const id = nextId++; intervals.set(id, fn); registered.resolve(id); return id; },
      clearIntervalFn: (id) => { intervals.delete(id); cleared.push(id); },
      streamSSEFn: ((c, cb, onError) =>
        streamSSE(c, async (stream) => {
          capturedStream = stream as unknown as { write: (data: string) => Promise<unknown> };
          await cb(stream);
        }, onError)) as typeof streamSSE,
    });

    const res = await api.request("/api/cli/runs/run-1/stream");
    expect(res.status).toBe(200);
    const intervalId = await registered.promise;
    expect(capturedStream).not.toBeNull();
    capturedStream!.write = () => Promise.reject(new Error("half-open dead socket"));

    const reader = res.body!.getReader();
    intervals.get(intervalId)!();

    expect((await reader.read()).done).toBe(true);
    expect(intervals.size).toBe(0);
    expect(cleared).toEqual([intervalId]);
    expect(unsubCalls).toBe(1);
  }, 20_000);
});

describe("Wave-19 Fix 3: page-film-worker and page.mjs settle exited on spawn error", () => {
  test("createFilmWorker settles stop/restart/close immediately when child emits error without exit", async () => {
    const spawned: Array<EventEmitter & { connected: boolean; kill: () => boolean }> = [];
    const worker = createFilmWorker("fake-cli.mjs", {
      spawnFn: () => {
        const proc = Object.assign(new EventEmitter(), {
          pid: undefined, connected: true, send: () => true, kill: () => true,
        });
        spawned.push(proc);
        return proc;
      },
    });

    worker.start();
    expect(spawned).toHaveLength(1);
    const restartPromise = worker.restart();
    spawned[0]!.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    await restartPromise;
    expect(spawned).toHaveLength(2);

    const closePromise = worker.close();
    spawned[1]!.emit("error", Object.assign(new Error("spawn EMFILE"), { code: "EMFILE" }));
    await closePromise;
  }, 20_000);

  test("buildPage close() settles immediately without waiting for 3000ms fallback when spawnBuild emits error", async () => {
    const filmDir = makeFilmFixture("studio-w19-page-err-");
    const sceneFile = join(filmDir, "src/scene.ts");
    let buildCalls = 0;
    const rebuildSpawned = deferred<EventEmitter>();

    const spawnFn = (_cmd: string, args: string[]) => {
      if (args.includes("--serve")) {
        return Object.assign(new EventEmitter(), {
          pid: undefined, connected: false, send: () => false, kill: () => true,
        });
      }
      buildCalls += 1;
      const resultFile = args[1]!;
      const proc = Object.assign(new EventEmitter(), {
        pid: undefined, stdin: new PassThrough(), kill: () => true,
      });
      if (buildCalls === 1) {
        queueMicrotask(() => {
          writeFileSync(
            resultFile,
            JSON.stringify({ ok: true, html: "<!doctype html><html><head></head><body>ok</body></html>", watchFiles: [sceneFile], warned: [] }),
          );
          proc.emit("close", 0, null);
        });
      } else {
        rebuildSpawned.resolve(proc);
      }
      return proc;
    };

    const page = await buildPage(
      { PROJECT: filmDir, SRC: join(filmDir, "src"), threeFrom: filmDir, handEdited: [] },
      { watch: true, debounceMs: 10, spawnFn },
    );

    writeFileSync(sceneFile, "export const DURATION = 6;\n");
    const rebuildChild = await rebuildSpawned.promise;
    const startedAt = Date.now();
    const closePromise = page.close();
    rebuildChild.emit("error", Object.assign(new Error("spawn EACCES"), { code: "EACCES" }));
    await closePromise;
    expect(Date.now() - startedAt).toBeLessThan(1000);
  }, 20_000);
});

describe("Wave-19 Fix 4: CameraLabEngine rejected dynamic import recovery and prefetch safety", () => {
  test("failed dances/assets dynamic imports clear cached promise, reset loading flags, recover on retry, and swallow prefetch failures", async () => {
    const emittedStates: Array<{ danceLoading: boolean; assetLoading: boolean; domain: string }> = [];
    let danceImports = 0;
    let assetImports = 0;
    let danceMounted = 0;
    let assetMounted = 0;
    const dancePrefetchCalled = deferred<void>();
    const assetPrefetchCalled = deferred<void>();

    const engine = Object.create(CameraLabEngine.prototype) as Record<string, unknown>;
    Object.assign(engine, {
      canvas: {}, scene: {}, disposed: false, domainLoadSeq: 0, assetSelectSeq: 0,
      mountedDomain: "camera", layoutDirty: false, shadowDirty: false,
      directorDragging: false, directorPointerId: -1,
      dancesController: null, dancesControllerPromise: null,
      assetsController: null, assetsControllerPromise: null,
      soundstage: { setStudioFloorVisible: noop, setCameraPropsVisible: noop },
      director: { group: { visible: true } },
      lightingRig: { applyCurrentSky: noop, applyLightingOverride: noop },
      postfx: { releaseTargets: noop },
      state: {
        domain: "camera", theme: "dark", flySpeed: 1, moveMode: "orbit",
        danceId: "idle", danceAngle: "front", danceLoading: false,
        assetId: "chair", assetAngle: "front", assetCutaway: false, assetLoading: false, playing: false,
      },
      invalidateShadow: noop, updateLayout: noop, markDirty: noop,
      emitFrame: noop, isHidden: () => true, scheduleTick: noop,
      emitState: () => {
        const st = engine.state as { danceLoading: boolean; assetLoading: boolean; domain: string };
        emittedStates.push({ domain: st.domain, danceLoading: st.danceLoading, assetLoading: st.assetLoading });
      },
      loadDancesModule: async () => {
        danceImports += 1;
        if (danceImports === 1) throw new Error("network chunk failed");
        return {
          DancesStageController: class {
            setFlySpeed = noop; setMoveMode = noop; unmount = noop; setTheme = noop; setAngle = noop;
            isLoading = () => false; mount = () => { danceMounted += 1; };
            loadDance = async () => {}; getDanceId = () => "idle";
          },
        };
      },
      loadAssetsModule: async () => {
        assetImports += 1;
        if (assetImports === 1) throw new Error("assets chunk failed");
        return {
          createAssetsStageController: () => ({
            setFlySpeed: noop, setMoveMode: noop, mount: () => { assetMounted += 1; },
            unmount: noop, setTheme: noop, setAngle: noop, setCutaway: noop,
            loadAsset: async () => {}, getTelemetry: () => ({ loading: false, assetId: "chair" }),
          }),
        };
      },
      loadDanceClipModule: () => { dancePrefetchCalled.resolve(); return Promise.reject(new Error("prefetch dance failed")); },
      loadAssetLoaderModule: () => { assetPrefetchCalled.resolve(); return Promise.reject(new Error("prefetch asset failed")); },
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      (engine.prefetchDance as (id: string) => void)("hiphop");
      (engine.prefetchAsset as (id: string) => void)("desk");
      await Promise.all([dancePrefetchCalled.promise, assetPrefetchCalled.promise]);
      for (let i = 0; i < 4; i++) await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    const setDomain = (d: "camera" | "dances" | "assets") =>
      (engine.setDomain as (domain: string) => Promise<void>)(d);

    await setDomain("dances");
    expect(danceImports).toBe(1);
    expect(engine.dancesControllerPromise).toBeNull();
    expect((engine.state as { danceLoading: boolean }).danceLoading).toBe(false);
    expect(emittedStates.at(-1)?.danceLoading).toBe(false);

    await setDomain("dances");
    expect(danceImports).toBe(2);
    expect(danceMounted).toBe(1);
    expect(engine.mountedDomain).toBe("dances");

    await setDomain("assets");
    expect(assetImports).toBe(1);
    expect(engine.assetsControllerPromise).toBeNull();
    expect((engine.state as { assetLoading: boolean }).assetLoading).toBe(false);
    expect(emittedStates.at(-1)?.assetLoading).toBe(false);

    await setDomain("assets");
    expect(assetImports).toBe(2);
    expect(assetMounted).toBe(1);
    expect(engine.mountedDomain).toBe("assets");
  }, 20_000);
});

describe("Wave-19 Fix 5: audio-process withSlot semaphore burst concurrency", () => {
  test("withSlot never exceeds MAX_JOBS = 2 even when burst callers arrive between wake-up and microtask resume", async () => {
    let running = 0;
    let maxConcurrent = 0;
    let enteredAfterRelease = 0;
    const d1 = deferred<void>();
    const d2 = deferred<void>();
    const nextSlotEntered = deferred<void>();
    const burstGates = Array.from({ length: 6 }, () => deferred<void>());
    const burstPromises: Array<Promise<string>> = [];

    const tracked = (label: string, gate: Promise<void>, signalAfterRelease = false) =>
      withSlot(async () => {
        running += 1;
        if (running > maxConcurrent) maxConcurrent = running;
        if (signalAfterRelease) {
          enteredAfterRelease += 1;
          if (enteredAfterRelease === 1) nextSlotEntered.resolve();
        }
        await gate;
        running -= 1;
        return label;
      });

    const job1 = withSlot(async () => {
      running += 1;
      if (running > maxConcurrent) maxConcurrent = running;
      await d1.promise;
      queueMicrotask(() => {
        for (let i = 0; i < burstGates.length; i++) {
          burstPromises.push(tracked(`burst-${i}`, burstGates[i]!.promise, true));
        }
      });
      running -= 1;
      return "job-1";
    });
    const job2 = tracked("job-2", d2.promise);
    const job3Gate = deferred<void>();
    const job3 = tracked("job-3", job3Gate.promise, true);

    expect(running).toBe(2);
    d1.resolve();
    await nextSlotEntered.promise;
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(maxConcurrent).toBe(2);
    expect(running).toBeLessThanOrEqual(2);

    d2.resolve();
    job3Gate.resolve();
    for (const gate of burstGates) gate.resolve();

    const results = await Promise.all([job1, job2, job3, ...burstPromises]);
    expect(results).toHaveLength(9);
    expect(maxConcurrent).toBe(2);
    expect(running).toBe(0);
  }, 20_000);
});
