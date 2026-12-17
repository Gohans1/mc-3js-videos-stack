import { afterAll, describe, expect, test } from "bun:test";
import { execFile, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLiteApi } from "../src/lite-api.mjs";
import { createLitePreviews } from "../src/lite-preview.mjs";
import { closeStaleTailscaleRoutes } from "../src/lite.mjs";
import { openVoicePlayground } from "../src/voice-playground.mjs";
import { startVoiceMobile } from "../voice-mobile/server";

const LITE_BIN = join(import.meta.dir, "../src/lite.mjs");
const tmpDirs: string[] = [];

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

const isPidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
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

const makeLiteFilmFixture = (prefix: string) => {
  const dir = makeTempDir(prefix);
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "renders/reference"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "w18-lite-film", "live-studio": { ratio: "9:16" } }));
  return dir;
};

const makeTrackedPlayground = (root: string) => {
  const real = openVoicePlayground({
    scope: "global",
    globalDir: root,
    env: {},
    configFile: join(root, "missing.json"),
    secretsFile: join(root, "missing.env"),
  });
  let closeCalls = 0;
  const wrapped = Object.assign(Object.create(Object.getPrototypeOf(real)), real, {
    close() {
      closeCalls += 1;
      real.close();
    },
  });
  return { playground: wrapped, getCloseCalls: () => closeCalls };
};

const expectUnreachable = async (url: URL) => {
  let failed = false;
  try { await fetch(url); } catch { failed = true; }
  expect(failed).toBe(true);
};

describe("Wave-18 Fix 1: lite-preview child/temp cleanup and createLiteApi.close()", () => {
  test(
    "createLitePreviews.close() kills active child tree, removes active tmp/srcSnap files, and rejects later prepares",
    async () => {
      const root = makeLiteFilmFixture("studio-w18-preview-close-");
      const videoFile = join(root, "renders/reference/clip.mp4");
      writeFileSync(videoFile, Buffer.alloc(1024 * 64, 0x2a));
      const statInfo = statSync(videoFile);
      const started = deferred<{ pid: number; srcSnap: string; tmp: string }>();
      let spawnedCount = 0;

      const previews = createLitePreviews(root, {
        probeVideo: async () => ({ ok: true, duration: 2, width: 1920, height: 1080 }),
        spawnFfmpeg: (args: string[], _timeoutMs: number, onDone: (err?: Error | null) => void) => {
          spawnedCount += 1;
          const srcSnap = args[args.indexOf("-i") + 1]!;
          const tmp = args[args.length - 1]!;
          writeFileSync(tmp, Buffer.alloc(1024, 0x55));
          const child = execFile(
            process.execPath,
            ["-e", "await Bun.sleep(60000);"],
            { windowsHide: true },
            (err) => onDone(err),
          );
          started.resolve({ pid: child.pid!, srcSnap, tmp });
          return child;
        },
      });

      const video = { rel: "renders/reference/clip.mp4", file: videoFile };
      const preparePromise = previews.prepare(video, statInfo);
      const { pid, srcSnap, tmp } = await started.promise;

      expect(pid).toBeGreaterThan(0);
      expect(isPidAlive(pid)).toBe(true);
      expect(existsSync(srcSnap)).toBe(true);
      expect(existsSync(tmp)).toBe(true);

      previews.close();
      previews.close();

      expect(await preparePromise).toBe(false);
      expect(isPidAlive(pid)).toBe(false);
      expect(existsSync(srcSnap)).toBe(false);
      expect(existsSync(tmp)).toBe(false);
      expect(await previews.prepare(video, statInfo)).toBe(false);
      expect(spawnedCount).toBe(1);
    },
    20_000,
  );

  test(
    "createLitePreviews sweeps stale .tmp.mp4 and .src.* files while preserving fresh, active, and finished previews",
    async () => {
      const root = makeLiteFilmFixture("studio-w18-preview-sweep-");
      const previewDir = join(root, "renders/live/lite-preview");
      mkdirSync(previewDir, { recursive: true });

      const nowMs = 1_800_000_000_000;
      const staleSec = (nowMs - 400_000) / 1000;
      const freshSec = (nowMs - 30_000) / 1000;
      const staleTmp = join(previewDir, "abc-v2-1.mp4.uuid1.tmp.mp4");
      const staleSrc = join(previewDir, "abc-v2-1.mp4.uuid1.src.mp4");
      const freshTmp = join(previewDir, "abc-v2-1.mp4.uuid2.tmp.mp4");
      const freshSrc = join(previewDir, "abc-v2-1.mp4.uuid2.src.mov");
      const finished = join(previewDir, "abc-v2-1.mp4");

      for (const file of [staleTmp, staleSrc, freshTmp, freshSrc, finished]) {
        writeFileSync(file, "data");
      }
      utimesSync(staleTmp, staleSec, staleSec);
      utimesSync(staleSrc, staleSec, staleSec);
      utimesSync(finished, staleSec, staleSec);
      utimesSync(freshTmp, freshSec, freshSec);
      utimesSync(freshSrc, freshSec, freshSec);

      const previews = createLitePreviews(root, { now: () => nowMs, timeoutMs: 90_000 });
      await previews.cleanup();

      expect(existsSync(staleTmp)).toBe(false);
      expect(existsSync(staleSrc)).toBe(false);
      expect(existsSync(freshTmp)).toBe(true);
      expect(existsSync(freshSrc)).toBe(true);
      expect(existsSync(finished)).toBe(true);

      const videoFile = join(root, "renders/reference/live.mp4");
      writeFileSync(videoFile, Buffer.alloc(1024 * 64, 0x11));
      const statInfo = statSync(videoFile);
      const inFlight = deferred<{ srcSnap: string; tmp: string }>();
      const release = deferred<void>();

      const activePreviews = createLitePreviews(root, {
        now: () => nowMs + 10_000_000,
        timeoutMs: 90_000,
        probeVideo: async () => ({ ok: true, duration: 2, width: 1920, height: 1080 }),
        spawnFfmpeg: (args: string[], _timeoutMs: number, onDone: (err?: Error | null) => void) => {
          const srcSnap = args[args.indexOf("-i") + 1]!;
          const tmp = args[args.length - 1]!;
          writeFileSync(tmp, "active-tmp");
          utimesSync(srcSnap, staleSec, staleSec);
          utimesSync(tmp, staleSec, staleSec);
          inFlight.resolve({ srcSnap, tmp });
          void release.promise.then(() => onDone(new Error("aborted")));
          return { pid: undefined, kill: () => {} };
        },
      });

      const job = activePreviews.prepare(
        { rel: "renders/reference/live.mp4", file: videoFile },
        statInfo,
      );
      const { srcSnap, tmp } = await inFlight.promise;
      await activePreviews.cleanup();

      expect(existsSync(srcSnap)).toBe(true);
      expect(existsSync(tmp)).toBe(true);

      release.resolve();
      expect(await job).toBe(false);
      activePreviews.close();
      previews.close();
    },
    20_000,
  );

  test(
    "createLiteApi.close() clears SSE keepalive intervals, closes SSE streams, notesWatcher, and previews idempotently",
    async () => {
      const root = makeLiteFilmFixture("studio-w18-api-close-");
      let previewCloses = 0;
      let watcherCloses = 0;
      let nextIntervalId = 1;
      const activeIntervals = new Set<number>();
      const clearedIntervals: number[] = [];
      const intervalRegistered = deferred<void>();

      const api = createLiteApi({
        projectDir: root,
        port: 5399,
        page: { dir: root, html: () => "<!doctype html><head></head>", error: () => null },
        previews: {
          prepare: async () => false,
          file: () => join(root, "renders/live/lite-preview/none.mp4"),
          close: () => {
            previewCloses += 1;
          },
        },
        watchNotes: () => ({
          sync: () => {},
          close: () => {
            watcherCloses += 1;
          },
        }),
        setIntervalFn: () => {
          const id = nextIntervalId++;
          activeIntervals.add(id);
          intervalRegistered.resolve();
          return id;
        },
        clearIntervalFn: (id: number) => {
          activeIntervals.delete(id);
          clearedIntervals.push(id);
        },
      });

      const res = await api.request("/api/events");
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(new TextDecoder().decode(first.value)).toContain("event: hello");
      await intervalRegistered.promise;
      expect(activeIntervals.size).toBe(1);

      const firstClose = api.close();
      expect(previewCloses).toBe(1);
      expect(watcherCloses).toBe(1);
      expect(activeIntervals.size).toBe(0);
      await Promise.all([firstClose, api.close()]);
      await api.close();

      expect(activeIntervals.size).toBe(0);
      expect(clearedIntervals).toEqual([1]);
      expect(watcherCloses).toBe(1);
      expect(previewCloses).toBe(1);
      expect((await reader.read()).done).toBe(true);
    },
    20_000,
  );
});

describe("Wave-18 Fix 2: lite.mjs runStop stale-PID Tailscale route cleanup", () => {
  test(
    "closeStaleTailscaleRoutes closes only recorded ports still proxying to info.port",
    async () => {
      const closed: number[] = [];
      const status = {
        Web: {
          "box.tail1.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:5321" } } },
          "box.tail1.ts.net:8444": { Handlers: { "/": { Proxy: "http://127.0.0.1:5999" } } },
          "box.tail1.ts.net:8445": { Handlers: { "/": { Proxy: "http://127.0.0.1:5321" } } },
        },
      };

      const result = await closeStaleTailscaleRoutes(
        { port: 5321, openedTailscalePorts: [8443, 8444, 8443, 8446] },
        {
          readStatus: async () => status,
          closeRouteFn: async (p: number) => {
            closed.push(p);
            return true;
          },
        },
      );
      expect(result).toEqual([8443]);
      expect(closed).toEqual([8443]);

      const offline = await closeStaleTailscaleRoutes(
        { port: 5321, openedTailscalePorts: [8443] },
        {
          readStatus: async () => null,
          closeRouteFn: async (p: number) => {
            closed.push(p);
            return true;
          },
        },
      );
      expect(offline).toEqual([]);
      expect(closed).toEqual([8443]);
    },
    20_000,
  );

  test(
    "lite.mjs --stop cleans matching Tailscale routes on dead PID and non-lite reused PID before removing studio-lite.json",
    async () => {
      const film = makeLiteFilmFixture("studio-w18-stop-stale-");
      const workDir = join(film, "renders/live");
      mkdirSync(workDir, { recursive: true });
      const infoFile = join(workDir, "studio-lite.json");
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

      const deadPid = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true }).pid;
      expect(Number.isInteger(deadPid) && deadPid > 0).toBe(true);
      writeFileSync(
        infoFile,
        JSON.stringify({
          port: targetPort,
          project: film,
          pid: deadPid,
          mode: "lite",
          openedTailscalePorts: [8443, 8444],
        }),
      );

      const env = { ...process.env, LIVE_PROJECT: film, LIVE_TAILSCALE_BIN: fakeBin };
      const runStop = () =>
        spawnSync(process.execPath, [LITE_BIN, "--stop"], { cwd: film, env, encoding: "utf8", timeout: 15_000 });
      const parseCalls = () =>
        readFileSync(logFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));

      const stopDead = runStop();
      expect(stopDead.status, stopDead.stderr).toBe(0);
      expect(existsSync(infoFile)).toBe(false);
      const deadCalls = parseCalls();
      expect(deadCalls).toContainEqual(["serve", "status", "--json"]);
      expect(deadCalls).toContainEqual(["serve", "--https=8443", "off"]);
      expect(deadCalls).not.toContainEqual(["serve", "--https=8444", "off"]);
      expect(deadCalls).not.toContainEqual(["serve", "--https=8445", "off"]);

      writeFileSync(logFile, "");
      const unrelated = spawn(process.execPath, ["-e", "await Bun.sleep(60000);"], {
        windowsHide: true,
        stdio: "ignore",
      });
      try {
        writeFileSync(
          infoFile,
          JSON.stringify({ port: targetPort, project: film, pid: unrelated.pid, mode: "lite", openedTailscalePorts: [8443, 8444] }),
        );
        const stopReused = runStop();
        expect(stopReused.status, stopReused.stderr).toBe(0);
        expect(existsSync(infoFile)).toBe(false);
        expect(isPidAlive(unrelated.pid!)).toBe(true);
        const reusedCalls = parseCalls();
        expect(reusedCalls).toContainEqual(["serve", "--https=8443", "off"]);
        expect(reusedCalls).not.toContainEqual(["serve", "--https=8444", "off"]);
      } finally {
        try { unrelated.kill("SIGKILL"); } catch {}
      }
    },
    20_000,
  );
});

describe("Wave-18 Fix 3: voice-mobile server close(), EADDRINUSE rollback, and browserBundle recovery", () => {
  test(
    "startVoiceMobile close() is idempotent, closes owned playground only, rolls back on EADDRINUSE, and recovers from failed browserBundle",
    async () => {
      const expectRejects = async (fn: () => Promise<unknown>) => {
        try {
          await fn();
          return undefined;
        } catch (err) {
          return err;
        }
      };

      const failOwned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-fail-"));
      const buildErr = await expectRejects(() =>
        startVoiceMobile({
          port: 0,
          openPlayground: () => failOwned.playground,
          buildBrowser: () => Promise.reject(new Error("transient build failure")),
        }),
      );
      expect(buildErr).toBeInstanceOf(Error);
      expect((buildErr as Error).message).toBe("transient build failure");
      expect(failOwned.getCloseCalls()).toBe(1);

      const owned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-owned-"));
      const started = await startVoiceMobile({ port: 0, openPlayground: () => owned.playground });
      const appUrl = new URL("app.js", started.url);
      const appRes = await fetch(appUrl);
      expect(appRes.status).toBe(200);
      expect((await appRes.text()).length).toBeGreaterThan(0);

      const occupiedPort = started.server.port!;
      const conflictOwned = makeTrackedPlayground(makeTempDir("voice-mobile-w18-conflict-"));
      const bindErr = await expectRejects(() =>
        startVoiceMobile({ port: occupiedPort, hostname: "127.0.0.1", openPlayground: () => conflictOwned.playground }),
      );
      expect(bindErr).toBeDefined();
      expect(conflictOwned.getCloseCalls()).toBe(1);

      const external = makeTrackedPlayground(makeTempDir("voice-mobile-w18-external-"));
      try {
        const externalBindErr = await expectRejects(() =>
          startVoiceMobile({ port: occupiedPort, hostname: "127.0.0.1", playground: external.playground }),
        );
        expect(externalBindErr).toBeDefined();
        expect(external.getCloseCalls()).toBe(0);

        const extServer = await startVoiceMobile({ port: 0, playground: external.playground });
        const extAppUrl = new URL("app.js", extServer.url);
        expect((await fetch(extAppUrl)).status).toBe(200);
        await extServer.close();
        await extServer.close();
        await expectUnreachable(extAppUrl);
        expect(external.getCloseCalls()).toBe(0);
      } finally {
        external.playground.close();
      }

      await Promise.all([started.close(), started.close()]);
      await started.close();
      await expectUnreachable(appUrl);
      expect(owned.getCloseCalls()).toBe(1);
    },
    20_000,
  );
});
