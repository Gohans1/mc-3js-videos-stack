import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { ALL, INITIAL_NAV, prepareLibraryNavState, selectLibraryView } from "../app/sound/library-view";
import type { LibraryItem } from "../app/sound/sound";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const STUDIO = join(import.meta.dir, "..");
const tmpDirs: string[] = [];

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

async function openWave14BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave14-browser.tsx");
  const built = await Bun.build({ entrypoints: [entry], target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");

  const slowRequested = Promise.withResolvers<void>();
  const slowGate = Promise.withResolvers<void>();
  const server = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/_openfilm/library/wave14-slow.html") {
        slowRequested.resolve();
        await slowGate.promise;
        return new Response(
          "<!doctype html><html><body><script>window.film = { frame() {} };</script></body></html>",
          { headers: { "content-type": "text/html" } },
        );
      }
      if (path === "/_wave14/wait-slow-request") {
        await slowRequested.promise;
        return new Response("ok");
      }
      if (path === "/_wave14/release-slow") {
        slowGate.resolve();
        return new Response("ok");
      }
      const file = files.get(path);
      return file
        ? new Response(file)
        : new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
            headers: { "content-type": "text/html" },
          });
    },
  });

  const view = await createSwiftShaderWebView({ webgl: true });
  try {
    await view.navigate(server.url.href);
  } catch (err) {
    slowGate.resolve();
    view.close();
    server.stop(true);
    throw err;
  }
  return {
    run: <T,>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      slowGate.resolve();
      view.close();
      server.stop(true);
    },
  };
}

async function bundleStudioModule<T>(entryPath: string): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "studio-wave14-"));
  tmpDirs.push(dir);
  const built = await Bun.build({
    entrypoints: [entryPath],
    outdir: dir,
    format: "esm",
    target: "browser",
    plugins: [
      {
        name: "wave14-stubs",
        setup(build) {
          const stub = (filter: RegExp, ns: string, contents: string) => {
            build.onResolve({ filter }, (a) => ({ path: a.path, namespace: ns }));
            build.onLoad({ filter: /.*/, namespace: ns }, () => ({ contents, loader: "js" }));
          };
          stub(/\?worker$/, "w", "export default class StubWorker {};");
          stub(/\?(?:worker&url|url)$/, "u", "export default 'blob:stub';");
          stub(
            /^film\/(edit|scene)$/,
            "f",
            "export const EDIT = { end: 10, beats: {} }; export const fromSource = () => []; export const SCENES = {};",
          );
        },
      },
    ],
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entryPath}`);
  const outFile = built.outputs.find((o) => o.kind === "entry-point")!.path;
  return (await import(pathToFileURL(outFile).href)) as T;
}

const makeLibraryItems = (count: number): LibraryItem[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `sfx-item-${i}`,
    title: i === 42 ? "Fast Air Whoosh" : `Ambient Texture ${i}`,
    category: i === 42 ? "transitions" : "ambience",
    kind: "sfx",
    seconds: 1.5,
  }));

function installSoundGlobals(fetchImpl: typeof fetch) {
  const g = globalThis as Record<string, unknown>;
  const noopEv = { addEventListener() {}, removeEventListener() {} };
  const storage = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  const overrides: Record<string, unknown> = {
    window: g,
    addEventListener: g.addEventListener ?? (() => {}),
    removeEventListener: g.removeEventListener ?? (() => {}),
    Audio: class {
      src = "";
      preload = "";
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play = () => Promise.resolve();
    },
    EventSource: class {
      addEventListener() {}
      removeEventListener() {}
    },
    document: {
      hidden: false,
      ...noopEv,
      createElement: () => ({ canPlayType: () => "probably", style: {} }),
      querySelector: () => null,
      documentElement: { style: { setProperty() {} } },
    },
    matchMedia: () => ({ matches: false, ...noopEv }),
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: storage(),
    localStorage: storage(),
    location: new URL("http://localhost:4173/"),
    AudioContext: class {},
    OfflineAudioContext: class {},
    AudioWorkletNode: class {},
    GainNode: class {},
    __STUDIO_BOOT: { features: { sound: true, cam: true }, tags: {}, small: false },
    fetch: fetchImpl,
  };
  const prev = new Map(Object.keys(overrides).map((k) => [k, [k in g, g[k]] as const]));
  Object.assign(g, overrides);
  return () => {
    for (const [k, [had, val]] of prev) {
      if (had) g[k] = val;
      else delete g[k];
    }
  };
}

type GlCounts = {
  loseContextCalls: number;
  texDisposes: number;
  matDisposes: number;
  geoDisposes: number;
  activeContextLostListeners: number;
};

describe("Wave-14 OpenFilmPreview synchronous unmount, init-throw, and webglcontextlost cleanup", () => {
  let page: Awaited<ReturnType<typeof openWave14BrowserPage>> | null = null;

  beforeAll(async () => {
    page = await openWave14BrowserPage();
  }, 45_000);

  afterAll(() => {
    page?.close();
    page = null;
  });

  test("releases WebGL context and layers synchronously on unmount while async render is in-flight", async () => {
    const res = await page!.run<{
      aliveBeforeUnmount: boolean;
      listenersBeforeUnmount: number;
      immediatelyAfterUnmount: GlCounts & { contextLost: boolean };
      afterSlowResponseSettled: Omit<GlCounts, "activeContextLostListeners"> & {
        remainingIframes: number;
        unhandledCount: number;
      };
    }>("testOpenFilmSyncUnmountWhileInflight()");

    expect(res.aliveBeforeUnmount).toBe(true);
    expect(res.listenersBeforeUnmount).toBe(2);
    expect(res.immediatelyAfterUnmount.contextLost).toBe(true);
    expect(res.immediatelyAfterUnmount.loseContextCalls).toBe(1);
    expect(res.immediatelyAfterUnmount.texDisposes).toBeGreaterThanOrEqual(1);
    expect(res.immediatelyAfterUnmount.matDisposes).toBeGreaterThanOrEqual(1);
    expect(res.immediatelyAfterUnmount.geoDisposes).toBeGreaterThanOrEqual(1);
    expect(res.immediatelyAfterUnmount.activeContextLostListeners).toBe(0);
    expect(res.afterSlowResponseSettled).toEqual({
      loseContextCalls: 1,
      texDisposes: res.immediatelyAfterUnmount.texDisposes,
      matDisposes: res.immediatelyAfterUnmount.matDisposes,
      geoDisposes: res.immediatelyAfterUnmount.geoDisposes,
      remainingIframes: 0,
      unhandledCount: 0,
    });
  }, 45_000);

  test("disposes WebGLRenderer immediately and shows alert when synchronous init throws", async () => {
    const res = await page!.run<{
      beforeUnmount: {
        injectedThrow: boolean;
        alertText: string;
        contextLost: boolean;
        loseContextCalls: number;
        activeContextLostListeners: number;
      };
      afterUnmount: { loseContextCalls: number; activeContextLostListeners: number };
    }>("testOpenFilmSyncInitThrowCleansUpRenderer()");

    expect(res.beforeUnmount.injectedThrow).toBe(true);
    expect(res.beforeUnmount.alertText).toContain("Simulated OpenFilm layers init failure");
    expect(res.beforeUnmount.contextLost).toBe(true);
    expect(res.beforeUnmount.loseContextCalls).toBe(1);
    expect(res.beforeUnmount.activeContextLostListeners).toBe(0);
    expect(res.afterUnmount).toEqual({ loseContextCalls: 1, activeContextLostListeners: 0 });
  }, 45_000);

  test("handles webglcontextlost with preventDefault, GPU disposal, persistent error alert, and listener cleanup", async () => {
    const res = await page!.run<{
      readyContextAlive: boolean;
      listenersWhileReady: number;
      afterLost: GlCounts & { defaultPrevented: boolean; alertText: string };
      alertAfterPropChange: string;
      afterUnmount: GlCounts;
      staleDefaultPrevented: boolean;
    }>("testOpenFilmWebglContextLostCleanup()");

    expect(res.readyContextAlive).toBe(true);
    expect(res.listenersWhileReady).toBe(2);
    expect(res.afterLost.defaultPrevented).toBe(true);
    expect(res.afterLost.alertText).toContain("graphics context");
    expect(res.afterLost.loseContextCalls).toBe(0);
    expect(res.afterLost.texDisposes).toBeGreaterThanOrEqual(1);
    expect(res.afterLost.matDisposes).toBeGreaterThanOrEqual(1);
    expect(res.afterLost.geoDisposes).toBeGreaterThanOrEqual(1);
    expect(res.afterLost.activeContextLostListeners).toBe(1);
    expect(res.alertAfterPropChange).toBe(res.afterLost.alertText);
    expect(res.afterUnmount).toEqual({
      loseContextCalls: 0,
      texDisposes: res.afterLost.texDisposes,
      matDisposes: res.afterLost.matDisposes,
      geoDisposes: res.afterLost.geoDisposes,
      activeContextLostListeners: 0,
    });
    expect(res.staleDefaultPrevented).toBe(false);
  }, 45_000);
});

describe("Wave-14 audio-search-client failure isolation and synchronous fallback", () => {
  type AudioSearchClientMod = typeof import("../app/sound/audio-search-client");
  let client: AudioSearchClientMod;

  beforeAll(async () => {
    client = await bundleStudioModule<AudioSearchClientMod>(
      join(STUDIO, "app/sound/audio-search-client.ts"),
    );
  });

  function withWorkerGlobal<T>(fn: () => T): T {
    const g = globalThis as Record<string, unknown>;
    const had = "Worker" in g;
    const prev = g.Worker;
    if (!had) g.Worker = class {};
    try {
      return fn();
    } finally {
      if (had) g.Worker = prev;
      else delete g.Worker;
      client.resetAudioSearchWorkerForTests();
    }
  }

  test("handles Worker constructor failure without retry loops and falls back to synchronous search", () => {
    withWorkerGlobal(() => {
      const items = makeLibraryItems(600);
      let ctorAttempts = 0;
      let availabilityChanges = 0;
      client.resetAudioSearchWorkerForTests(() => {
        ctorAttempts += 1;
        throw new Error("worker chunk missing");
      });
      const unsub = client.subscribeAudioSearchWorkerAvailability(() => {
        availabilityChanges += 1;
      });
      try {
        expect(client.isAudioSearchWorkerAvailable()).toBe(true);
        expect(client.requestAudioSearchWorker(items, "whoosh", undefined, () => {})).toBeNull();
        expect(client.requestAudioSearchWorker(items, "whoosh", undefined, () => {})).toBeNull();
        expect(ctorAttempts).toBe(1);
        expect(availabilityChanges).toBe(1);
        expect(client.isAudioSearchWorkerAvailable()).toBe(false);
        expect(client.pendingAudioSearchCountForTests()).toBe(0);

        const prepared = prepareLibraryNavState({
          items,
          favs: new Set<string>(),
          coreKitIds: new Set<string>(),
          kitItems: {},
          navGroup: ALL,
          origin: ALL,
          edition: ALL,
          source: ALL,
          query: "whoosh",
          kindOf: () => "sfx",
          narrationName: undefined,
          voiceCount: 0,
          voiceSection: { count: 0, leaves: [] },
          precomputedSearch: client.isAudioSearchWorkerAvailable()
            ? { matched: [], scores: new Map(), preSortedByScore: true }
            : null,
        });
        const view = selectLibraryView(prepared, { nav: INITIAL_NAV, origin: ALL, edition: ALL, source: ALL });
        expect(view.shown.map((x) => x.name)).toEqual(["sfx-item-42"]);
      } finally {
        unsub();
      }
    });
  });

  test("terminates worker, clears pending closures, and notifies active callers on onerror, onmessageerror, and postMessage throw", () => {
    withWorkerGlobal(() => {
      const items = makeLibraryItems(600);
      const makeFakeWorker = (throwOnSearch = false) => ({
        onmessage: null as ((ev: MessageEvent) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onmessageerror: null as ((ev: MessageEvent) => void) | null,
        terminated: false,
        postMessage(msg: { type?: string }) {
          if (throwOnSearch && msg?.type === "search") throw new Error("postMessage failed");
        },
        terminate() {
          this.terminated = true;
        },
      });

      const w1 = makeFakeWorker();
      let ctorCount = 0;
      client.resetAudioSearchWorkerForTests(() => {
        ctorCount += 1;
        return w1 as unknown as Worker;
      });
      let err1 = 0;
      let err2 = 0;
      let errCancelled = 0;
      client.requestAudioSearchWorker(items, "whoosh", undefined, () => {}, () => {
        err1 += 1;
      });
      const cancelMid = client.requestAudioSearchWorker(items, "ambient", undefined, () => {}, () => {
        errCancelled += 1;
      });
      client.requestAudioSearchWorker(items, "texture", undefined, () => {}, () => {
        err2 += 1;
      });
      cancelMid?.();
      expect(client.pendingAudioSearchCountForTests()).toBe(2);

      const errEvent = new Event("error", { cancelable: true });
      w1.onerror?.(errEvent);
      expect(errEvent.defaultPrevented).toBe(true);
      expect(w1.terminated).toBe(true);
      expect(client.isAudioSearchWorkerAvailable()).toBe(false);
      expect(client.pendingAudioSearchCountForTests()).toBe(0);
      expect(err1).toBe(1);
      expect(err2).toBe(1);
      expect(errCancelled).toBe(0);
      expect(client.requestAudioSearchWorker(items, "whoosh", undefined, () => {})).toBeNull();
      expect(ctorCount).toBe(1);

      const w2 = makeFakeWorker();
      client.resetAudioSearchWorkerForTests(() => w2 as unknown as Worker);
      let msgErrCalls = 0;
      client.requestAudioSearchWorker(items, "whoosh", undefined, () => {}, () => {
        msgErrCalls += 1;
      });
      expect(client.pendingAudioSearchCountForTests()).toBe(1);
      w2.onmessageerror?.(new MessageEvent("messageerror"));
      expect(w2.terminated).toBe(true);
      expect(client.isAudioSearchWorkerAvailable()).toBe(false);
      expect(client.pendingAudioSearchCountForTests()).toBe(0);
      expect(msgErrCalls).toBe(1);

      const w3 = makeFakeWorker(true);
      client.resetAudioSearchWorkerForTests(() => w3 as unknown as Worker);
      let postErrCalls = 0;
      const cancel3 = client.requestAudioSearchWorker(items, "whoosh", undefined, () => {}, () => {
        postErrCalls += 1;
      });
      expect(cancel3).toBeNull();
      expect(w3.terminated).toBe(true);
      expect(client.isAudioSearchWorkerAvailable()).toBe(false);
      expect(client.pendingAudioSearchCountForTests()).toBe(0);
      expect(postErrCalls).toBe(0);
    });
  });
});

describe("Wave-14 sound.ts peaks LRU cap and timeline clip pinning", () => {
  test("bounds peaks cache to MAX_PEAKS_CACHE, refreshes recency on read, and pins active timeline clips", async () => {
    const requestedPeaks: string[] = [];
    const restoreGlobals = installSoundGlobals(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("/api/sound")) {
        return Response.json({
          data: {
            beds: [{ name: "pin-bed", from: 0, to: 10 }],
            sfx: [{ name: "pin-sfx", at: 1 }],
            tracks: [],
            narration: "pin-narr",
          },
          library: [
            { name: "pin-bed", kind: "bgm", seconds: 10 },
            { name: "pin-sfx", kind: "sfx", seconds: 1 },
            { name: "pin-narr", kind: "sfx", seconds: 5 },
          ],
          live: false,
        });
      }
      if (url === "/api/sfx/peaks") {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(rawBody) as { names?: string[] };
        const names = body.names ?? [];
        requestedPeaks.push(...names);
        return Response.json({
          peaks: Object.fromEntries(names.map((n) => [n, { step: 0.02, peaks: [0.25, 0.75] }])),
        });
      }
      return new Response("not found", { status: 404 });
    });

    try {
      const sound = await bundleStudioModule<typeof import("../app/sound/sound")>(
        join(STUDIO, "app/sound/sound.ts"),
      );
      await sound.loadSound();
      const cap = sound.MAX_PEAKS_CACHE;
      expect(cap).toBe(512);

      await Promise.all([sound.loadPeaks("pin-bed"), sound.loadPeaks("pin-sfx"), sound.loadPeaks("pin-narr")]);
      await Promise.all([sound.loadPeaks("lib-hot"), sound.loadPeaks("lib-cold")]);
      await Promise.all(Array.from({ length: cap - 5 }, (_, i) => sound.loadPeaks(`lib-fill-${i}`)));

      requestedPeaks.length = 0;
      expect(sound.peaksOf("lib-hot")).not.toBeNull();
      expect(requestedPeaks).toEqual([]);

      await Promise.all(Array.from({ length: 20 }, (_, i) => sound.loadPeaks(`lib-overflow-${i}`)));

      requestedPeaks.length = 0;
      expect(sound.peaksOf("pin-bed")).not.toBeNull();
      expect(sound.peaksOf("pin-sfx")).not.toBeNull();
      expect(sound.peaksOf("pin-narr")).not.toBeNull();
      expect(sound.peaksOf("lib-hot")).not.toBeNull();
      expect(sound.peaksOf("lib-overflow-19")).not.toBeNull();
      await Promise.resolve();
      expect(requestedPeaks).toEqual([]);

      expect(sound.peaksOf("lib-cold")).toBeNull();
      expect(await sound.loadPeaks("lib-cold")).toEqual({ step: 0.02, peaks: [0.25, 0.75] });
      expect(requestedPeaks).toEqual(["lib-cold"]);

      sound.invalidateSoundCaches();
      expect(sound.peaksOf("pin-bed")).toBeNull();
    } finally {
      restoreGlobals();
    }
  }, 30_000);
});
