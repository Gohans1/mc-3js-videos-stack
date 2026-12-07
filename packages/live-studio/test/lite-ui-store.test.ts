import { describe, expect, it } from "bun:test";

import { createLiteNoteOutbox } from "../app/lite/note-outbox.ts";
import {
  createLiteController,
  liteCatalogErrorOf,
  liteCatalogVideosOf,
  liteComposeOf,
  liteVideoPathOf,
  liteVideoReloadSeqOf,
} from "../app/lite/store.ts";
import type { CompareVideoCatalog, LiteFilmMeta, Note } from "../app/lite/types.ts";

class MemoryStorage {
  private map = new Map<string, string>();
  get(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
  set(key: string, value: string): boolean {
    this.map.set(key, value);
    return true;
  }
  remove(key: string): void {
    this.map.delete(key);
  }
}

it("keeps two intentional identical replies when recovering a legacy Lite queue", () => {
  const storage = new MemoryStorage();
  const legacy = JSON.stringify({ note1: [{ again: "Keep it" }, { again: "Keep it" }] });
  storage.set("liteUnsentEdits", legacy);
  const before = createLiteNoteOutbox(storage).getUnsentOps().note1;
  expect(before).toHaveLength(2);
  expect(before[0].operationId).not.toBe(before[1].operationId);
  expect(storage.get("liteUnsentEdits")).toBeNull();
  storage.set("liteUnsentEdits", legacy);
  const recovered = createLiteNoteOutbox(storage);
  expect(recovered.getUnsentOps().note1).toEqual(before);
  recovered.dropOp("note1", before[0]);
  expect(createLiteNoteOutbox(storage).getUnsentOps().note1).toEqual([before[1]]);
});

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
  it("syncs external claims without fetching videos or replacing unchanged notes", async () => {
    const server = makeServer();
    const fetch = makeFakeFetch(server);
    const sentTags: (string | null)[] = [];
    let tag = '"initial"';
    const ctrl = createLiteController({
      storage: new MemoryStorage(),
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await fetch(input, init);
        if (input !== "/api/notes") return res;
        const sentTag = new Headers(init?.headers).get("if-none-match");
        sentTags.push(sentTag);
        if (sentTag === tag) return new Response(null, { status: 304 });
        res.headers.set("etag", tag);
        return res;
      }) as typeof fetch,
    });
    await ctrl.init();
    server.requests.length = 0;
    const original = ctrl.store.getState().notes;
    await ctrl.syncNotes();
    expect(ctrl.store.getState().notes).toBe(original);

    tag = '"claimed"';
    server.notes[0] = { ...server.notes[0]!, state: "fixing", claimedAt: "2026-01-01T01:05:00Z" };
    const pending = ctrl.syncNotes();
    expect(ctrl.syncNotes()).toBe(pending);
    await pending;
    expect(ctrl.store.getState().notes[0]?.state).toBe("fixing");
    expect(sentTags).toEqual([null, '"initial"', '"initial"']);
    expect(server.requests.map(({ url }) => url)).toEqual(["/api/notes", "/api/notes"]);
    ctrl.dispose();
  });

  it("returns to the original video and playhead after inspecting both proof frames", async () => {
    const server = makeServer();
    const home = "renders/reference/v2_helper.mp4";
    const proof = "renders/draft.mp4";
    const seeks: [number, boolean][] = [];
    const notices: string[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      onSeek: (t, switched) => seeks.push([t, switched]),
      onNotice: (n) => notices.push(n.title),
    });
    await ctrl.init();
    ctrl.selectVideo(home);
    const note = {
      ...server.notes[0]!,
      t: 4,
      compareVideo: { path: proof, startSec: 0, layout: "single" as const },
    };

    expect(ctrl.jumpToNote(note, 4, 2.25)).toBe(true);
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(proof);
    expect(ctrl.jumpToNote(note, 8, 4)).toBe(true);
    expect(
      ctrl.jumpToNote(
        { ...note, compareVideo: { ...note.compareVideo, path: "removed.mp4" } },
        4,
        8,
      ),
    ).toBe(false);
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(proof);
    expect(notices).toContain("Recorded video is unavailable");
    expect(ctrl.returnFromNote()).toBe(true);
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(home);
    expect(seeks).toEqual([
      [4, true],
      [8, false],
      [2.25, true],
    ]);
    expect(ctrl.returnFromNote()).toBe(false);

    expect(ctrl.jumpToNote(note, 4, 2.25)).toBe(true);
    ctrl.selectVideo(home);
    expect(ctrl.jumpToNote(note, 8, 3.5)).toBe(true);
    expect(ctrl.returnFromNote()).toBe(true);
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(home);
    expect(seeks.slice(-2)).toEqual([
      [8, true],
      [3.5, true],
    ]);

    expect(ctrl.jumpToNote(note, 4, 3.5)).toBe(true);
    expect(ctrl.jumpToNote(note, 8, 6)).toBe(true);
    expect(ctrl.returnFromNote()).toBe(true);
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(proof);
    expect(seeks.slice(-2)).toEqual([
      [8, false],
      [6, false],
    ]);
    ctrl.dispose();
  });

  it("restores the previous audible volume when unmuting after dragging to zero", () => {
    const ctrl = createLiteController();

    ctrl.setVolume(0.35);
    ctrl.setVolume(0);
    expect(ctrl.store.getState().muted).toBe(true);

    ctrl.setMuted(false);
    expect(ctrl.store.getState().volume).toBe(0.35);
  });

  it("unmutes when the volume is raised", () => {
    const ctrl = createLiteController();
    ctrl.setMuted(true);

    ctrl.setVolume(0.4);
    expect(ctrl.store.getState()).toMatchObject({ muted: false, volume: 0.4 });
  });

  it("remembers the audible volume and mute setting across Lite reloads", () => {
    const storage = new MemoryStorage();
    const first = createLiteController({ storage });
    first.setVolume(0.4);
    first.setVolume(0);
    first.dispose();

    const reloaded = createLiteController({ storage });
    expect(reloaded.store.getState()).toMatchObject({ muted: true, volume: 0.4 });
    reloaded.setMuted(false);
    reloaded.dispose();

    expect(createLiteController({ storage }).store.getState()).toMatchObject({
      muted: false,
      volume: 0.4,
    });
  });

  it("keeps review dots off by default and remembers an explicit choice", () => {
    const storage = new MemoryStorage();
    const first = createLiteController({ storage });
    expect(first.store.getState()).toMatchObject({ showStageNotes: true, showReviewPins: false });
    first.setShowReviewPins(true);
    first.dispose();
    const reloaded = createLiteController({ storage });
    expect(reloaded.store.getState()).toMatchObject({ showStageNotes: true, showReviewPins: true });
    reloaded.dispose();
  });

  it("creates a note with compare metadata and captured media, then flushes to API", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();
    ctrl.onVideoMetadata(1080, 960, 55);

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
    expect(created).toBeDefined();
    expect(created?.shot).toBe(1);
    expect(created?.compareVideo?.path).toBe("renders/reference/ref_vs_draft.mp4");
    expect(created?.compareVideo?.duration).toBe(55);
    expect(created?.img).toBe(`notes/img/${created!.id}.jpg`);
    expect(created?.crop).toBe(`notes/img/${created!.id}_crop.jpg`);
    expect(server.notes).toHaveLength(3);
  });

  it.each(["", "Snap to the umbrella opening"])(
    "saves a timed note with combined feedback and draft %j",
    async (draft) => {
      const server = makeServer();
      const ctrl = createLiteController({
        fetchFn: makeFakeFetch(server),
        storage: new MemoryStorage(),
      });
      await ctrl.init();
      ctrl.openCreateNote({ x: 0.4, y: 0.5, what: "right" }, 6.25, false);
      ctrl.setDraft(draft);
      const feedback = {
        types: ["transition", "sfx"] as const,
        rating: 8,
        refDirection: "more" as const,
        keyAction: true,
      };
      ctrl.setFeedback({ ...feedback, types: [...feedback.types] });

      await ctrl.saveCompose({
        capture: async () => ({ img: null, crop: null, strip: null, frames: [], dimensions: null }),
      });
      await ctrl.whenFlushed();

      expect(server.notes.at(-1)).toMatchObject({ ...feedback, t: 6.25 });
      expect(server.notes.at(-1)?.text).toBe(
        draft || "Transition · SFX · 8/10 · More like ref · Key action",
      );
    },
  );

  it("approves a 9/10 fix, keeps questions answer-only, and preserves legacy note actions", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    const note = (id: string) => ctrl.store.getState().notes.find((n) => n.id === id);
    const checkNote = ctrl.store.getState().notes.find((n) => n.id === "check1")!;
    const review = { fixAt: checkNote.fixes!.at(-1)!.at, rating: 9 };
    expect(ctrl.reviewNote(checkNote, review)).toBe(true);
    await ctrl.whenFlushed();
    const approved = ctrl.store.getState().notes.find((n) => n.id === "check1");
    expect(approved?.state).toBe("done");
    expect(approved?.fixes?.at(-1)?.review?.rating).toBe(9);
    expect(server.requests.find((r) => r.url === "/api/notes/check1")?.body).toEqual({ review });

    const askNote = ctrl.store.getState().notes.find((n) => n.id === "ask1")!;
    expect(ctrl.reviewNote(askNote, { fixAt: askNote.fixes!.at(-1)!.at, rating: 10 })).toBe(false);
    expect(server.requests.some((r) => r.url === "/api/notes/ask1")).toBe(false);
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
    expect(ctrl.store.getState().notes.some((n) => n.id === "ask1")).toBe(true);
    expect(server.requests.findLast((request) => request.url === "/api/notes/ask1")?.body).toEqual({
      restore: true,
    });

    server.conflictNextOp = true;
    ctrl.reopenNote(note("check1")!);
    await ctrl.whenFlushed();
    expect(
      server.requests.filter((r) => r.url === "/api/notes" && r.method === "GET").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("keeps the fix review linked to its attempt while retrying a temporary connection failure", async () => {
    const server = makeServer();
    server.opStatusQueue = [503];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    const note = ctrl.store.getState().notes.find((n) => n.id === "check1")!;
    const fixAt = note.fixes!.at(-1)!.at;
    expect(
      ctrl.reviewNote(note, { fixAt: "superseded fix", rating: 8, text: "Sky is still green" }),
    ).toBe(false);
    const review = { fixAt, rating: 8, text: "Sky is still green" };
    expect(ctrl.reviewNote(note, review)).toBe(true);
    const reopened = ctrl.store.getState().notes.find((n) => n.id === note.id);
    expect(reopened?.state).toBe("open");
    expect(reopened?.fixes?.at(-1)?.review).toMatchObject({ rating: 8, text: review.text });
    expect(reopened?.asks?.at(-1)?.text).toContain(review.text);

    await ctrl.whenFlushed();
    expect(server.requests.filter((r) => r.url === "/api/notes/check1").map((r) => r.body)).toEqual(
      [{ review }, { review }],
    );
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
    expect(storage.keys().filter((key) => key.startsWith("liteUnsentNotes"))).toEqual([]);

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
    expect(server.notes.some((n) => n.text === "Large note retried slim")).toBe(true);
    expect(ctrl.store.getState().flushStatus).toBe("idle");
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

  it("ignores an automatic retry from before switching away and back", async () => {
    const ctrl = createLiteController({ fetchFn: makeFakeFetch(makeServer()) });
    await ctrl.init();
    const path = "renders/reference/ref_vs_draft.mp4";
    const reloadSeq = liteVideoReloadSeqOf(ctrl.store.getState());

    const retry = ctrl.loadVideos(undefined, { path, reloadSeq });
    ctrl.selectVideo("renders/draft.mp4");
    ctrl.selectVideo(path);

    expect(await retry).toBeNull();
    expect(liteVideoPathOf(ctrl.store.getState())).toBe(path);
    ctrl.dispose();
  });
});
