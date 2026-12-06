import { describe, expect, it } from "bun:test";

import {
  createLiteController,
  liteCatalogErrorOf,
  liteCatalogVideosOf,
  liteComposeOf,
} from "../app/lite/store.ts";
import type { CompareVideoCatalog, LiteFilmMeta, Note } from "../app/lite/types.ts";

class MemoryStorage {
  private map = new Map<string, string>();
  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  set(key: string, value: string): boolean {
    this.map.set(key, value);
    return true;
  }
  remove(key: string): void {
    this.map.delete(key);
  }
}

interface FakeServerState {
  film: LiteFilmMeta;
  catalog: CompareVideoCatalog;
  notes: Note[];
  failNextPost?: boolean;
  failVideos?: boolean;
  failNotesGet?: boolean;
  postStatusQueue?: number[];
  conflictNextOp?: boolean;
  opStatusQueue?: number[];
  requests: { method: string; url: string; body?: unknown }[];
}

const makeFakeFetch = (server: FakeServerState): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    server.requests.push({ method, url, body });

    if (url === "/api/film.json") {
      return new Response(JSON.stringify(server.film), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "/api/compare-videos") {
      if (server.failVideos) {
        return new Response("down", { status: 503 });
      }
      return new Response(JSON.stringify(server.catalog), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "/api/notes" && method === "GET") {
      if (server.failNotesGet) {
        return new Response("down", { status: 503 });
      }
      const nums = Object.fromEntries(server.notes.map((n, i) => [n.id, i + 1]));
      return new Response(JSON.stringify(server.notes), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-note-numbers": JSON.stringify(nums),
        },
      });
    }
    if (url === "/api/notes" && method === "POST") {
      if (server.failNextPost) {
        server.failNextPost = false;
        throw new Error("offline");
      }
      const forcedStatus = server.postStatusQueue?.shift();
      if (forcedStatus) {
        return new Response(`status ${forcedStatus}`, { status: forcedStatus });
      }
      const payload = body as { note: Note; img?: string; crop?: string; refs?: string[] };
      const saved: Note = {
        ...payload.note,
        ...(payload.img ? { img: `notes/img/${payload.note.id}.jpg` } : {}),
        ...(payload.crop ? { crop: `notes/img/${payload.note.id}_crop.jpg` } : {}),
        ...(payload.refs?.length
          ? { refs: payload.refs.map((_, i) => `notes/img/${payload.note.id}_r${i}.jpg`) }
          : {}),
      };
      server.notes.push(saved);
      return new Response("ok", { status: 200 });
    }
    if (url.startsWith("/api/notes/") && method === "POST") {
      const id = url.slice("/api/notes/".length);
      if (server.conflictNextOp) {
        server.conflictNextOp = false;
        return new Response("conflict", { status: 409 });
      }
      const forcedStatus = server.opStatusQueue?.shift();
      if (forcedStatus) {
        return new Response(`status ${forcedStatus}`, { status: forcedStatus });
      }
      const op = body as Record<string, unknown>;
      if (op.remove) {
        server.notes = server.notes.filter((n) => n.id !== id);
      } else if (op.restore) {
        if (!server.notes.some((n) => n.id === id)) {
          server.notes.push({
            id,
            at: "2026-01-01T00:00:00.000Z",
            t: 1,
            time: "00:01.000",
            frame: 30,
            shot: 0,
            text: typeof op.text === "string" ? op.text : "Restored",
            done: false,
          });
        }
      }
      return new Response("ok", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

const vid = (
  path: string,
  category: "compare" | "render",
  mtimeMs: number,
  layout: "hstack" | "single",
) => ({
  path,
  name: path.split("/").pop()!,
  category,
  size: 500,
  mtimeMs,
  startSec: 0,
  layout,
});

const makeServer = (): FakeServerState => ({
  film: {
    name: "demo-film",
    ratio: "9:16",
    duration: 20,
    shots: [
      { t: 0, name: "Intro" },
      { t: 5, name: "Action" },
    ],
  },
  catalog: {
    videos: [
      vid("renders/reference/v2_helper.mp4", "compare", 9000, "hstack"),
      vid("renders/reference/ref_vs_draft.mp4", "compare", 8000, "hstack"),
      vid("renders/draft.mp4", "render", 9500, "single"),
    ],
    defaultPath: "renders/reference/v2_helper.mp4",
    canBuild: { ref: null, ours: "renders/draft.mp4" },
  },
  notes: [
    {
      id: "check1",
      at: "2026-01-01T00:00:00.000Z",
      t: 2,
      time: "00:02.000",
      frame: 60,
      shot: 0,
      shotName: "Intro",
      text: "Fix sky color",
      done: true,
      state: "check",
      fixes: [{ what: "Adjusted sky grade", at: "2026-01-01T01:00:00.000Z" }],
    },
    {
      id: "ask1",
      at: "2026-01-01T00:01:00.000Z",
      t: 6,
      time: "00:06.000",
      frame: 180,
      shot: 1,
      shotName: "Action",
      text: "Move actor",
      done: true,
      state: "check",
      fixes: [{ what: "Left or right?", at: "2026-01-01T01:05:00.000Z", ask: true }],
    },
  ],
  requests: [],
});

const waitBackoff = (ctrl: ReturnType<typeof createLiteController>) =>
  new Promise<void>((resolve) => {
    if (ctrl.store.getState().flushStatus === "backoff") return resolve();
    const unsub = ctrl.store.subscribe((s) => {
      if (s.flushStatus === "backoff") {
        unsub();
        resolve();
      }
    });
  });

const cap =
  (tag: string, dims: [number, number] = [640, 360]) =>
  async () => ({
    img: `data:image/jpeg;base64,/9j/${tag}`,
    crop: null,
    strip: null,
    frames: [],
    dimensions: dims,
  });

describe("Lite store controller", () => {
  it("creates a note with compare metadata and captured media, then flushes to API", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    ctrl.openCreateNote({ x: 0.75, y: 0.5, what: "OURS · right" }, 6.5, false);
    ctrl.setDraft("Right side arm clips through wall");
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/frame",
        crop: "data:image/jpeg;base64,/9j/crop",
        strip: null,
        frames: [],
        dimensions: [1080, 960],
      }),
    });
    await ctrl.whenFlushed();

    expect(liteComposeOf(ctrl.store.getState())).toBeNull();
    const created = ctrl.store
      .getState()
      .notes.find((n) => n.text === "Right side arm clips through wall");
    expect(created?.shot).toBe(1);
    expect(created?.compareVideo?.path).toBe("renders/reference/ref_vs_draft.mp4");
    expect(created?.img).toBe(`notes/img/${created!.id}.jpg`);
    expect(created?.crop).toBe(`notes/img/${created!.id}_crop.jpg`);
    expect(server.notes).toHaveLength(3);
  });

  it("handles approve, answer AI ask, remember, edit, delete, restore, and 409 reload", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    const note = (id: string) => ctrl.store.getState().notes.find((n) => n.id === id);
    const checkNote = note("check1")!;
    expect(ctrl.approveNote(checkNote)).toBe(true);
    await ctrl.whenFlushed();
    expect(note("check1")?.state).toBe("done");

    const askNote = note("ask1")!;
    expect(ctrl.answerNote(askNote, "Move left by 1 block")).toBe(true);
    await ctrl.whenFlushed();
    expect(note("ask1")?.state).toBe("open");

    expect(ctrl.rememberNote(askNote, "film")).toBe(true);
    await ctrl.whenFlushed();
    expect(note("ask1")?.remember?.scope).toBe("film");

    ctrl.removeNote(askNote);
    await ctrl.whenFlushed();
    expect(note("ask1")).toBeUndefined();
    ctrl.restoreNote(askNote);
    await ctrl.whenFlushed();
    expect(note("ask1")).toBeDefined();

    server.conflictNextOp = true;
    ctrl.reopenNote(note("check1")!);
    await ctrl.whenFlushed();
    expect(
      server.requests.filter((r) => r.url === "/api/notes" && r.method === "GET").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("queues failed saves in storage and recovers from HTTP 400 vs retries HTTP 413 slim", async () => {
    const server = makeServer();
    server.failNextPost = true;
    const storage = new MemoryStorage();
    const notices: { title: string; description?: string; type?: string }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage,
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
    });
    await ctrl.init();

    ctrl.openCreateNote(null, 3.0, false);
    ctrl.setDraft("Queued offline note");
    await ctrl.saveCompose({ capture: cap("offline") });
    await ctrl.whenFlushed();
    expect(server.notes.some((n) => n.text === "Queued offline note")).toBe(true);
    expect(storage.get("liteUnsentNotes")).toBe("[]");

    server.postStatusQueue = [400];
    ctrl.openCreateNote(null, 1.0, false);
    ctrl.setDraft("Bad payload note");
    await ctrl.saveCompose({ capture: cap("bad") });
    await ctrl.whenFlushed();
    expect(ctrl.getUnsentNotes()).toHaveLength(0);
    expect(notices.some((n) => n.type === "error" && n.description === "Bad payload note")).toBe(
      true,
    );

    server.postStatusQueue = [413];
    ctrl.openCreateNote({ x: 0.5, y: 0.5, what: "REF · left" }, 2.0, false);
    ctrl.setDraft("Large note retried slim");
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/main",
        crop: "data:image/jpeg;base64,/9j/crop",
        strip: "data:image/jpeg;base64,/9j/strip",
        frames: [{ t: 2, img: "data:image/jpeg;base64,/9j/f0" }],
        dimensions: [640, 360],
      }),
    });
    await ctrl.whenFlushed();
    const lastReq = server.requests
      .filter((r) => r.url === "/api/notes" && r.method === "POST")
      .at(-1)?.body as Record<string, unknown>;
    expect(lastReq.strip).toBeUndefined();
    expect(lastReq.crop).toBeUndefined();
    expect(lastReq.img).toBe("data:image/jpeg;base64,/9j/main");
  });

  it("wakes retry backoff immediately when flushNotes is called on reconnect, including after sync fetch throws", async () => {
    const server = makeServer();
    const baseFetch = makeFakeFetch(server);
    let failSyncOnce = true;
    const syncThrowFetch: typeof fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (
        url === "/api/notes" &&
        (init?.method ?? "GET").toUpperCase() === "POST" &&
        failSyncOnce
      ) {
        failSyncOnce = false;
        throw new Error("sync offline");
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const ctrl = createLiteController({
      fetchFn: syncThrowFetch,
      storage: new MemoryStorage(),
      retryDelayMs: 60_000,
    });
    await ctrl.init();
    const backoff = waitBackoff(ctrl);
    ctrl.openCreateNote(null, 2.0, false);
    ctrl.setDraft("Reconnect note");
    await ctrl.saveCompose({ capture: cap("reconnect") });
    await backoff;
    expect(ctrl.store.getState().flushStatus).toBe("backoff");

    const t0 = performance.now();
    await ctrl.flushNotes();
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    expect(server.notes.some((n) => n.text === "Reconnect note")).toBe(true);
    ctrl.dispose();
  });

  it("cancels in-flight flush and backoff cleanly on dispose without post-dispose mutations or notices", async () => {
    const server = makeServer();
    const baseFetch = makeFakeFetch(server);
    let releasePost!: (res: Response) => void;
    let postAttempts = 0;

    const heldFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/notes" && (init?.method ?? "GET").toUpperCase() === "POST") {
        postAttempts++;
        if (postAttempts === 1)
          return new Promise<Response>((resolve) => {
            releasePost = resolve;
          });
        return new Response("down", { status: 503 });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const notices: { title: string }[] = [];
    const ctrl = createLiteController({
      fetchFn: heldFetch,
      storage: new MemoryStorage(),
      retryDelayMs: 25,
      onNotice: (n) => notices.push(n),
    });
    await ctrl.init();

    ctrl.openCreateNote(null, 1.0, false);
    ctrl.setDraft("In-flight note");
    await ctrl.saveCompose({ capture: cap("held") });
    await Promise.resolve();

    const flushingPromise = ctrl.whenFlushed();
    ctrl.dispose();
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    releasePost(new Response("bad request", { status: 400 }));
    await flushingPromise;
    expect(notices).toHaveLength(0);
    expect(ctrl.store.getState().notes.some((n) => n.text === "In-flight note")).toBe(true);

    const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
    const origSet = globalThis.setTimeout;
    const origClear = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id = origSet(fn, ms, ...args);
      pendingTimers.add(id);
      return id;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      if (id !== undefined) pendingTimers.delete(id);
      origClear(id);
    }) as typeof clearTimeout;
    try {
      const backoff = waitBackoff(ctrl);
      const retryRun = ctrl.flushNotes();
      await backoff;
      expect(pendingTimers.size).toBeGreaterThan(0);
      const attemptsBeforeDispose = postAttempts;
      ctrl.dispose();
      await retryRun;
      expect(pendingTimers.size).toBe(0);
      expect(ctrl.store.getState().flushStatus).toBe("idle");
      expect(postAttempts).toBe(attemptsBeforeDispose);
    } finally {
      globalThis.setTimeout = origSet;
      globalThis.clearTimeout = origClear;
    }
  });

  it("drops stale out-of-order loadVideos failure after a newer catalog succeeds", async () => {
    const server = makeServer();
    const baseFetch = makeFakeFetch(server);
    let releaseFirstVideos!: () => void;
    let videoCalls = 0;

    const racedFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/compare-videos" && ++videoCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstVideos = resolve;
        });
        return new Response("stale failure", { status: 503 });
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const ctrl = createLiteController({
      fetchFn: racedFetch,
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    const first = ctrl.loadVideos();
    const second = ctrl.loadVideos();
    await second;
    expect(ctrl.store.getState().catalog.status).toBe("ready");
    expect(liteCatalogErrorOf(ctrl.store.getState())).toBeNull();

    releaseFirstVideos();
    await first;
    expect(ctrl.store.getState().catalog.status).toBe("ready");
    expect(liteCatalogErrorOf(ctrl.store.getState())).toBeNull();
    expect(liteCatalogVideosOf(ctrl.store.getState())).toHaveLength(3);
  });
});
