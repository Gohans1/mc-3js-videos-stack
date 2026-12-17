import { afterAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openFilm } from "../src/film.mjs";
import { isWavFile } from "../src/film-engine/audio-dsp.mjs";
import { openFilmHistory } from "../src/history.mjs";
import { openLessonFiles } from "../src/lesson-files.mjs";
import {
  createTailscalePortTracker as createLitePortTracker,
  tailscaleLink as liteTailscaleLink,
} from "../src/lite.mjs";
import {
  createTailscalePortTracker as createLivePortTracker,
  tailscaleLink as liveTailscaleLink,
} from "../src/live.mjs";
import { watchNotesFile } from "../src/notes.mjs";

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

interface FakeWatcher extends EventEmitter {
  closed: number;
  close(): void;
  trigger(eventType: string, filename: string | null): void;
}

const createFakeWatcher = (listener?: (eventType: string, filename: string | null) => void): FakeWatcher => {
  const emitter = new EventEmitter() as FakeWatcher;
  emitter.closed = 0;
  emitter.close = () => {
    emitter.closed += 1;
  };
  emitter.trigger = (eventType: string, filename: string | null) => {
    listener?.(eventType, filename);
  };
  return emitter;
};

const makeWatchFactory = (watchers: FakeWatcher[], throwOnPaths: Set<string> = new Set()) =>
  (target: unknown, optsOrListener?: unknown, maybeListener?: unknown) => {
    const key = String(target);
    if (throwOnPaths.has(key)) {
      throw Object.assign(new Error(`EACCES: ${key}`), { code: "EACCES" });
    }
    const listener =
      typeof optsOrListener === "function"
        ? (optsOrListener as (eventType: string, filename: string | null) => void)
        : typeof maybeListener === "function"
          ? (maybeListener as (eventType: string, filename: string | null) => void)
          : undefined;
    const watcher = createFakeWatcher(listener);
    watchers.push(watcher);
    return watcher;
  };

const serveStatusForPort = (port: number, httpsPort: number) => ({
  Web: {
    [`box.tail1.ts.net:${httpsPort}`]: {
      Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } },
    },
  },
});

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe("Wave-17 Fix 1: Tailscale route leak & startup race", () => {
  test(
    "live.mjs aborts before openRoute when already stopped and cleans up mid-flight opens idempotently",
    async () => {
      const allowed: string[] = [];
      const film = { allowHost: (h: string) => allowed.push(h) };
      let openCalls = 0;

      const aborted = await liveTailscaleLink(film, 4321, { Web: {} }, {
        isStopped: () => true,
        openRouteFn: async () => {
          openCalls += 1;
          return serveStatusForPort(4321, 8443);
        },
      });
      expect(openCalls).toBe(0);
      expect(aborted).toEqual({ links: [], openedPorts: [] });

      let stoppedDuringRead = false;
      const abortedAfterStatus = await liveTailscaleLink(film, 4321, undefined, {
        isStopped: () => stoppedDuringRead,
        readStatus: async () => {
          stoppedDuringRead = true;
          return { Web: {} };
        },
        openRouteFn: async () => {
          openCalls += 1;
          return serveStatusForPort(4321, 8443);
        },
      });
      expect(openCalls).toBe(0);
      expect(abortedAfterStatus).toEqual({ links: [], openedPorts: [] });

      let stoppedMidOpen = false;
      const closedPorts: number[] = [];
      const tracker = createLivePortTracker({
        isStopped: () => stoppedMidOpen,
        closeRouteFn: async (p: number) => {
          closedPorts.push(p);
          return true;
        },
      });
      const gate = deferred();
      const pending = liveTailscaleLink(film, 4321, { Web: {} }, {
        isStopped: () => stoppedMidOpen,
        onOpen: (p: number) => tracker.onOpen(p),
        onOpenStart: () => tracker.beginOpen(),
        closeRouteFn: (p: number, t: number) => tracker.closePort(p, t),
        openRouteFn: async (_port: number, _status: unknown, { onOpen }: { onOpen?: (p: number) => void }) => {
          await gate.promise;
          onOpen?.(8443);
          return serveStatusForPort(4321, 8443);
        },
      });
      expect(tracker.hasPending()).toBe(true);
      stoppedMidOpen = true;
      const closeAllPromise = tracker.closeAll([], 1500);
      gate.resolve();
      const res = await pending;
      await closeAllPromise;
      await tracker.closeAll([8443], 1500);

      expect(res).toEqual({ links: [], openedPorts: [] });
      expect(allowed).toEqual([]);
      expect(tracker.ports).toEqual([]);
      expect(closedPorts).toEqual([8443]);
    },
    20_000,
  );

  test(
    "live.mjs registers port immediately on onOpen, deduplicates, and closes if stopped before return",
    async () => {
      const allowed: string[] = [];
      const film = { allowHost: (h: string) => allowed.push(h) };
      let stopped = false;
      const closedPorts: number[] = [];
      const tracker = createLivePortTracker({
        isStopped: () => stopped,
        closeRouteFn: async (p: number) => {
          closedPorts.push(p);
          return true;
        },
      });
      const afterOnOpen = deferred();
      const continueOpen = deferred();

      const pending = liveTailscaleLink(film, 4321, { Web: {} }, {
        isStopped: () => stopped,
        onOpen: (p: number) => tracker.onOpen(p),
        onOpenStart: () => tracker.beginOpen(),
        closeRouteFn: (p: number, t: number) => tracker.closePort(p, t),
        openRouteFn: async (_port: number, _status: unknown, { onOpen }: { onOpen?: (p: number) => void }) => {
          onOpen?.(8444);
          onOpen?.(8444);
          afterOnOpen.resolve();
          await continueOpen.promise;
          return serveStatusForPort(4321, 8444);
        },
      });

      await afterOnOpen.promise;
      expect(tracker.ports).toEqual([8444]);
      stopped = true;
      continueOpen.resolve();

      const res = await pending;
      await tracker.closeAll([8444], 1500);
      expect(res).toEqual({ links: [], openedPorts: [] });
      expect(tracker.ports).toEqual([]);
      expect(closedPorts).toEqual([8444]);
      expect(allowed).toEqual([]);
    },
    20_000,
  );

  test(
    "lite.mjs aborts pre-stop and immediately closes routes opened across SIGINT/SIGTERM race",
    async () => {
      const allowed: string[] = [];
      const hosts = { allow: (h: string) => allowed.push(h) };
      let openCalls = 0;

      const aborted = await liteTailscaleLink(hosts, 5321, { Web: {} }, {
        isStopped: () => true,
        openRouteFn: async () => {
          openCalls += 1;
          return serveStatusForPort(5321, 8445);
        },
      });
      expect(openCalls).toBe(0);
      expect(aborted).toEqual({ links: [], openedPorts: [] });

      let stopped = false;
      const closedPorts: number[] = [];
      const tracker = createLitePortTracker({
        isStopped: () => stopped,
        closeRouteFn: async (p: number) => {
          closedPorts.push(p);
          return true;
        },
      });
      const gate = deferred();

      const pending = liteTailscaleLink(hosts, 5321, { Web: {} }, {
        isStopped: () => stopped,
        onOpen: (p: number) => tracker.onOpen(p),
        onOpenStart: () => tracker.beginOpen(),
        closeRouteFn: (p: number, t: number) => tracker.closePort(p, t),
        openRouteFn: async (_port: number, _status: unknown, { onOpen }: { onOpen?: (p: number) => void }) => {
          await gate.promise;
          onOpen?.(8445);
          onOpen?.(8445);
          return serveStatusForPort(5321, 8445);
        },
      });

      stopped = true;
      const shutdownClose = tracker.closeAll([], 1500);
      gate.resolve();
      const res = await pending;
      await shutdownClose;
      await tracker.closeAll([8445], 1500);

      expect(res).toEqual({ links: [], openedPorts: [] });
      expect(tracker.ports).toEqual([]);
      expect(closedPorts).toEqual([8445]);
      expect(allowed).toEqual([]);
    },
    20_000,
  );
});

describe("Wave-17 Fix 2: FSWatcher error handlers & lesson-files TOCTOU", () => {
  test(
    "lesson-files handles dir/parent watcher errors, fsWatch throws, and debounce readFileSync TOCTOU",
    async () => {
      const root = makeTempDir("studio-w17-lessons-");
      const lessonsDir = join(root, "lessons");
      mkdirSync(lessonsDir, { recursive: true });
      const fileA = join(lessonsDir, "alpha.md");
      const fileB = join(lessonsDir, "beta.md");
      writeFileSync(fileA, "initial alpha\n", "utf8");
      writeFileSync(fileB, "initial beta\n", "utf8");

      const watchers: FakeWatcher[] = [];
      let nextErrorCode: string | null = null;
      let readWait = deferred<string>();
      const store = openLessonFiles(lessonsDir, {
        watchFn: makeWatchFactory(watchers),
        readFileFn: (p: string) => {
          if (nextErrorCode) {
            const code = nextErrorCode;
            nextErrorCode = null;
            readWait.resolve(code);
            throw Object.assign(new Error(`simulated ${code}`), { code });
          }
          return Buffer.from(p === fileA ? "updated alpha\n" : "initial beta\n", "utf8");
        },
      });

      const changes: string[][] = [];
      let changeWait = deferred<string[]>();
      const unwatch = store.watch(
        (paths: string[]) => {
          changes.push(paths);
          changeWait.resolve(paths);
        },
        { debounceMs: 0 },
      );
      expect(watchers.length).toBe(1);
      const dirWatcher = watchers[0]!;

      for (const code of ["EPERM", "EBUSY", "EISDIR", "ENOENT"]) {
        readWait = deferred<string>();
        nextErrorCode = code;
        dirWatcher.trigger("change", "alpha.md");
        expect(await readWait.promise).toBe(code);
      }

      changeWait = deferred<string[]>();
      dirWatcher.trigger("change", "alpha.md");
      expect(await changeWait.promise).toEqual(["alpha.md"]);
      expect(changes.at(-1)).toEqual(["alpha.md"]);

      dirWatcher.emit("error", Object.assign(new Error("EPERM watch"), { code: "EPERM" }));
      expect(dirWatcher.closed).toBe(1);
      unwatch();

      const missingDir = join(root, "missing-lessons");
      const parentWatchers: FakeWatcher[] = [];
      const missingStore = openLessonFiles(missingDir, {
        watchFn: makeWatchFactory(parentWatchers),
      });
      const unwatchParent = missingStore.watch(() => {}, { debounceMs: 0 });
      expect(parentWatchers.length).toBe(1);
      parentWatchers[0]!.emit("error", Object.assign(new Error("ENOENT parent"), { code: "ENOENT" }));
      expect(parentWatchers[0]!.closed).toBe(1);
      unwatchParent();

      const throwingStore = openLessonFiles(lessonsDir, {
        watchFn: makeWatchFactory([], new Set([lessonsDir, root])),
      });
      const unwatchThrow = throwingStore.watch(() => {}, { debounceMs: 0 });
      unwatchThrow();
      expect(throwingStore.list().length).toBe(2);
    },
    20_000,
  );

  test(
    "film.mjs, notes.mjs, and history.mjs attach FSWatcher error handlers and survive fsWatch throws",
    () => {
      const root = makeTempDir("studio-w17-watchers-");
      mkdirSync(join(root, "src"), { recursive: true });
      mkdirSync(join(root, "renders/live"), { recursive: true });
      writeFileSync(join(root, "src/scene.ts"), "export const DURATION = 1;\n", "utf8");
      writeFileSync(
        join(root, "src/edit.json"),
        JSON.stringify({ end: 1, voice: { edits: [] }, beats: {} }),
        "utf8",
      );
      writeFileSync(join(root, "renders/live/mix_dry.wav"), Buffer.alloc(44));
      writeFileSync(join(root, "renders/live/trials.json"), JSON.stringify({}), "utf8");
      writeFileSync(join(root, "package.json"), JSON.stringify({ name: "w17-film" }), "utf8");

      const notesPath = join(root, "renders/live/notes.jsonl");
      const noteWatchers: FakeWatcher[] = [];
      const noteWatch = watchNotesFile(notesPath, () => {}, {
        debounceMs: 0,
        watchFn: makeWatchFactory(noteWatchers),
      });
      expect(noteWatchers.length).toBe(1);
      noteWatchers[0]!.emit("error", Object.assign(new Error("notes watch err"), { code: "EPERM" }));
      expect(noteWatchers[0]!.closed).toBe(1);
      noteWatch.close();

      const noteThrowWatch = watchNotesFile(notesPath, () => {}, {
        debounceMs: 0,
        watchFn: makeWatchFactory([], new Set([join(root, "renders/live")])),
      });
      noteThrowWatch.close();

      const historyWatchers: FakeWatcher[] = [];
      const history = openFilmHistory(root, {
        watchFn: makeWatchFactory(historyWatchers),
      });
      history.start();
      expect(historyWatchers.length).toBe(1);
      historyWatchers[0]!.emit("error", Object.assign(new Error("history watch err"), { code: "EIO" }));
      expect(historyWatchers[0]!.closed).toBe(1);
      history.close();

      const historyThrow = openFilmHistory(root, {
        watchFn: makeWatchFactory([], new Set([root])),
      });
      historyThrow.start();
      expect(historyThrow.list().length).toBeGreaterThanOrEqual(1);
      historyThrow.close();

      const filmWatchers: FakeWatcher[] = [];
      const film = openFilm(root, {
        send: () => {},
        activity: { add: () => {} },
        watchFn: makeWatchFactory(filmWatchers, new Set([join(root, "src/edit.json")])),
      });
      film.start();
      expect(filmWatchers.length).toBeGreaterThan(0);
      for (const w of filmWatchers) {
        w.emit("error", Object.assign(new Error("film watch err"), { code: "ENOENT" }));
        expect(w.closed).toBe(1);
      }
      film.stop();
    },
    20_000,
  );
});

describe("Wave-17 Fix 3: 12-byte WAV header sniff", () => {
  test(
    "isWavFile validates real WAV vs non-WAV vs short/missing/dir and reads strictly 12 bytes with fd cleanup",
    () => {
      const root = makeTempDir("studio-w17-wav-");
      const validWav = join(root, "valid.wav");
      const badMagic = join(root, "not.mp3");
      const shortFile = join(root, "short.wav");
      const emptyFile = join(root, "empty.wav");
      const missingFile = join(root, "missing.wav");
      const subDir = join(root, "folder");
      mkdirSync(subDir, { recursive: true });

      const header = Buffer.alloc(44);
      header.write("RIFF", 0, "ascii");
      header.writeUInt32LE(36, 4);
      header.write("WAVE", 8, "ascii");
      writeFileSync(validWav, header);
      writeFileSync(badMagic, Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00\x00\x00extra"));
      writeFileSync(shortFile, Buffer.from("RIFF\x00\x00\x00\x00WAV", "ascii"));
      writeFileSync(emptyFile, Buffer.alloc(0));

      expect(isWavFile(validWav)).toBe(true);
      expect(isWavFile(badMagic)).toBe(false);
      expect(isWavFile(shortFile)).toBe(false);
      expect(isWavFile(emptyFile)).toBe(false);
      expect(isWavFile(missingFile)).toBe(false);
      expect(isWavFile(subDir)).toBe(false);

      const calls: Array<{ length: number; position: number | null; closedFd: number | null }> = [];
      let closedFd: number | null = null;
      const ok = isWavFile(validWav, {
        open: () => 42,
        read: (_fd: number, buf: Buffer, offset: number, length: number, position: number | null) => {
          calls.push({ length, position, closedFd: null });
          Buffer.from("RIFF\x24\x00\x00\x00WAVE", "ascii").copy(buf, offset, 0, length);
          return 12;
        },
        close: (fd: number) => {
          closedFd = fd;
        },
      });
      expect(ok).toBe(true);
      expect(calls).toEqual([{ length: 12, position: 0, closedFd: null }]);
      expect(closedFd).toBe(42);

      let shortClosedFd: number | null = null;
      const partial = isWavFile(validWav, {
        open: () => 43,
        read: (_fd: number, buf: Buffer, offset: number) => {
          Buffer.from("RIFF\x24\x00\x00\x00WAVE", "ascii").copy(buf, offset, 0, 12);
          return 11;
        },
        close: (fd: number) => {
          shortClosedFd = fd;
        },
      });
      expect(partial).toBe(false);
      expect(shortClosedFd).toBe(43);

      let errClosedFd: number | null = null;
      const errored = isWavFile(validWav, {
        open: () => 44,
        read: () => {
          throw Object.assign(new Error("EIO"), { code: "EIO" });
        },
        close: (fd: number) => {
          errClosedFd = fd;
        },
      });
      expect(errored).toBe(false);
      expect(errClosedFd).toBe(44);
    },
    20_000,
  );
});
