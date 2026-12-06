import { describe, expect, it } from "bun:test";

import { createLiteNoteOutbox } from "../app/lite/note-outbox.ts";
import {
  createLiteController,
  liteCatalogErrorOf,
  liteCatalogVideosOf,
  liteComposeOf,
  liteDraftOf,
  liteInkMarksOf,
  liteInkToolOf,
  liteNoteSavingOf,
  liteVideoErrorOf,
  liteVideoMetaOf,
  liteVideoPathOf,
  liteVideoReadyOf,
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
      {
        path: "renders/reference/v2_helper.mp4",
        name: "v2_helper.mp4",
        category: "compare",
        size: 500,
        mtimeMs: 9000,
        startSec: 0,
        layout: "hstack",
      },
      {
        path: "renders/reference/ref_vs_draft.mp4",
        name: "ref_vs_draft.mp4",
        category: "compare",
        size: 1200,
        mtimeMs: 8000,
        startSec: 0,
        layout: "hstack",
      },
      {
        path: "renders/draft.mp4",
        name: "draft.mp4",
        category: "render",
        size: 800,
        mtimeMs: 9500,
        startSec: 0,
        layout: "single",
      },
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

  it("loads film, auto-selects latest explicit compare video, and loads notes with numbers", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });

    await ctrl.init();
    const s = ctrl.store.getState();

    expect(s.film.name).toBe("demo-film");
    expect(liteVideoPathOf(s)).toBe("renders/reference/ref_vs_draft.mp4");
    expect(liteCatalogVideosOf(s)).toHaveLength(3);
    expect(s.notes).toHaveLength(2);
    expect(s.noteNumbers).toEqual({ check1: 1, ask1: 2 });
  });

  it("switches videos and preserves selection across manual refresh", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });

    await ctrl.init();
    ctrl.selectVideo("renders/draft.mp4");
    expect(liteVideoPathOf(ctrl.store.getState())).toBe("renders/draft.mp4");

    await ctrl.refreshAll();
    expect(liteVideoPathOf(ctrl.store.getState())).toBe("renders/draft.mp4");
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
    expect(ctrl.store.getState().notes.find((n) => n.id === "ask1")?.state).toBe("open");

    expect(ctrl.rememberNote(askNote, "film")).toBe(true);
    await ctrl.whenFlushed();
    expect(ctrl.store.getState().notes.find((n) => n.id === "ask1")?.remember?.scope).toBe("film");

    ctrl.removeNote(askNote);
    await ctrl.whenFlushed();
    expect(ctrl.store.getState().notes.some((n) => n.id === "ask1")).toBe(false);

    ctrl.restoreNote(askNote);
    await ctrl.whenFlushed();
    expect(ctrl.store.getState().notes.some((n) => n.id === "ask1")).toBe(true);
    expect(server.requests.findLast((request) => request.url === "/api/notes/ask1")?.body).toEqual({
      restore: true,
    });

    server.conflictNextOp = true;
    const latest = ctrl.store.getState().notes.find((n) => n.id === "check1")!;
    ctrl.reopenNote(latest);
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

  it("queues failed saves in storage and retries cleanly", async () => {
    const server = makeServer();
    server.failNextPost = true;
    const storage = new MemoryStorage();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage,
      retryDelayMs: 10,
    });
    await ctrl.init();

    ctrl.openCreateNote(null, 3.0, false);
    ctrl.setDraft("Queued offline note");
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/offline",
        crop: null,
        strip: null,
        frames: [],
        dimensions: [640, 360],
      }),
    });
    await ctrl.whenFlushed();

    expect(server.notes.some((n) => n.text === "Queued offline note")).toBe(true);
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    expect(storage.keys().filter((key) => key.startsWith("liteUnsentNotes"))).toEqual([]);
  });

  it("cancels dirty create compose with undo when switching videos and restores original video on undo", async () => {
    const server = makeServer();
    let lastNotice: { title: string; undo?: () => void } | null = null;
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => {
        lastNotice = n;
      },
    });
    await ctrl.init();

    ctrl.openCreateNote({ x: 0.25, y: 0.5, what: "REF · left" }, 2.0, true);
    ctrl.setDraft("Unsaved note on compare clip");
    ctrl.setInkMarks([
      {
        kind: "box",
        t: 2.0,
        pts: [
          [0.1, 0.1],
          [0.4, 0.4],
        ],
      },
    ]);

    ctrl.selectVideo("renders/draft.mp4");
    expect(liteVideoPathOf(ctrl.store.getState())).toBe("renders/draft.mp4");
    expect(liteComposeOf(ctrl.store.getState())).toBeNull();
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(0);
    expect(lastNotice?.undo).toBeDefined();

    lastNotice!.undo!();
    expect(liteVideoPathOf(ctrl.store.getState())).toBe("renders/reference/ref_vs_draft.mp4");
    expect(liteComposeOf(ctrl.store.getState())?.kind).toBe("create");
    expect(liteDraftOf(ctrl.store.getState())).toBe("Unsaved note on compare clip");
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(1);
  });

  it("ignores non-null ink tools while editing a note", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    const note = ctrl.store.getState().notes[0]!;
    ctrl.openEditNote(note, false);
    ctrl.setInkTool("pen");
    expect(liteInkToolOf(ctrl.store.getState())).toBeNull();
    ctrl.setInkTool("box");
    expect(liteInkToolOf(ctrl.store.getState())).toBeNull();
  });

  it("preserves wasPlaying and resume when re-tapping video during an open create compose", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    ctrl.openCreateNote({ x: 0.2, y: 0.5, what: "REF · left" }, 3.0, true);
    ctrl.openCreateNote({ x: 0.8, y: 0.5, what: "OURS · right" }, 3.0, false);
    const compose = liteComposeOf(ctrl.store.getState());
    expect(compose?.kind).toBe("create");
    if (compose?.kind === "create") {
      expect(compose.wasPlaying).toBe(true);
      expect(compose.resume).toBe(true);
      expect(compose.pin?.what).toBe("OURS · right");
    }
  });

  it("recovers from permanent HTTP 400 and retries HTTP 413 with heavy media stripped without stalling queue", async () => {
    const server = makeServer();
    const notices: { title: string; description?: string; type?: string }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
    });
    await ctrl.init();

    server.postStatusQueue = [400];
    ctrl.openCreateNote(null, 1.0, false);
    ctrl.setDraft("Bad payload note");
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/bad",
        crop: null,
        strip: null,
        frames: [],
        dimensions: [640, 360],
      }),
    });
    await ctrl.whenFlushed();

    expect(ctrl.store.getState().flushStatus).toBe("idle");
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

    const postReqs = server.requests.filter((r) => r.url === "/api/notes" && r.method === "POST");
    const lastReqBody = postReqs.at(-1)?.body as Record<string, unknown>;
    expect(lastReqBody.strip).toBeUndefined();
    expect(lastReqBody.frames).toBeUndefined();
    expect(lastReqBody.crop).toBeUndefined();
    expect(lastReqBody.img).toBe("data:image/jpeg;base64,/9j/main");
    expect(server.notes.some((n) => n.text === "Large note retried slim")).toBe(true);
    expect(ctrl.store.getState().flushStatus).toBe("idle");
  });

  it("preserves dirty create compose with Undo on openEditNote and blocks openEditNote while noteSaving", async () => {
    const server = makeServer();
    const notices: { title: string; undo?: () => void }[] = [];
    const seeks: { t: number; clipChanged: boolean }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
      onSeek: (t, clipChanged) => seeks.push({ t, clipChanged }),
    });
    await ctrl.init();

    const targetNote = ctrl.store.getState().notes[0]!;
    ctrl.openCreateNote({ x: 0.3, y: 0.4, what: "REF · left" }, 4.5, false);
    ctrl.setDraft("Important unsaved observation");
    ctrl.setInkMarks([
      {
        kind: "box",
        t: 4.5,
        pts: [
          [0.1, 0.2],
          [0.4, 0.5],
        ],
      },
    ]);
    const revBefore = ctrl.store.getState().inkRev;

    ctrl.openEditNote(targetNote, false);
    expect(liteComposeOf(ctrl.store.getState())?.kind).toBe("edit");
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(0);
    expect(ctrl.store.getState().inkRev).toBeGreaterThan(revBefore);
    const undoNotice = notices.at(-1);
    expect(undoNotice?.undo).toBeDefined();

    undoNotice!.undo!();
    expect(liteComposeOf(ctrl.store.getState())?.kind).toBe("create");
    expect(liteDraftOf(ctrl.store.getState())).toBe("Important unsaved observation");
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(1);
    expect(seeks.at(-1)).toEqual({ t: 4.5, clipChanged: false });

    let releaseCapture!: () => void;
    const saving = ctrl.saveCompose({
      capture: () =>
        new Promise((resolve) => {
          releaseCapture = () =>
            resolve({
              img: "data:image/jpeg;base64,/9j/a",
              crop: null,
              strip: null,
              frames: [],
              dimensions: [640, 360],
            });
        }),
    });
    expect(liteNoteSavingOf(ctrl.store.getState())).toBe(true);
    ctrl.openEditNote(targetNote, false);
    ctrl.setDraft("Mutated during save");
    ctrl.setInkTool("pen");
    ctrl.setInkMarks([]);
    ctrl.openCreateNote(null, 9.0, false);
    ctrl.closeCompose();
    expect(ctrl.store.getState().composeState.status).toBe("create-saving");
    expect(liteDraftOf(ctrl.store.getState())).toBe("Important unsaved observation");
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(1);

    releaseCapture();
    await saving;
    await ctrl.whenFlushed();
    expect(ctrl.store.getState().composeState.status).toBe("closed");
  });

  it("uses non-blocking statusPill instead of toasts for routine actions and warns on offline refresh", async () => {
    const server = makeServer();
    const notices: { title: string; type?: string; undo?: () => void }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
    });
    await ctrl.init();

    const checkNote = ctrl.store.getState().notes.find((n) => n.id === "check1")!;
    ctrl.reviewNote(checkNote, { fixAt: checkNote.fixes!.at(-1)!.at, rating: 10 });
    expect(notices).toHaveLength(0);
    expect(ctrl.store.getState().statusPill).toContain("Approved");

    const askNote = ctrl.store.getState().notes.find((n) => n.id === "ask1")!;
    ctrl.rememberNote(askNote, "film");
    expect(notices).toHaveLength(0);
    expect(ctrl.store.getState().statusPill).toContain("Remember");

    ctrl.answerNote(askNote, "Shift left");
    expect(notices).toHaveLength(0);
    expect(ctrl.store.getState().statusPill).toContain("Sent back to AI");
    await ctrl.whenFlushed();

    server.failVideos = true;
    await ctrl.refreshAll();
    expect(notices.some((n) => n.type === "warning" || n.type === "error")).toBe(true);
  });

  it("seeks back to original timestamp on video-switch Undo and cancelCompose Undo", async () => {
    const server = makeServer();
    const notices: { title: string; undo?: () => void }[] = [];
    const seeks: { t: number; clipChanged: boolean }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
      onSeek: (t, clipChanged) => seeks.push({ t, clipChanged }),
    });
    await ctrl.init();

    ctrl.openCreateNote({ x: 0.2, y: 0.3, what: "REF · left" }, 7.25, false);
    ctrl.setDraft("Switch draft");
    ctrl.selectVideo("renders/draft.mp4");
    notices.at(-1)!.undo!();
    expect(liteVideoPathOf(ctrl.store.getState())).toBe("renders/reference/ref_vs_draft.mp4");
    expect(seeks.at(-1)).toEqual({ t: 7.25, clipChanged: true });

    ctrl.cancelCompose();
    notices.at(-1)!.undo!();
    expect(seeks.at(-1)).toEqual({ t: 7.25, clipChanged: false });
  });

  it("sets autoFocus=false for draw/drag opens and autoFocus=true by default for pin/button opens", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    ctrl.openCreateNote(null, 1.0, false, { autoFocus: false });
    const drawCompose = liteComposeOf(ctrl.store.getState());
    expect(drawCompose?.kind).toBe("create");
    if (drawCompose?.kind === "create") {
      expect(drawCompose.autoFocus).toBe(false);
    }

    ctrl.closeCompose();
    ctrl.openCreateNote({ x: 0.25, y: 0.5, what: "REF · left" }, 2.0, false);
    const pinCompose = liteComposeOf(ctrl.store.getState());
    expect(pinCompose?.kind).toBe("create");
    if (pinCompose?.kind === "create") {
      expect(pinCompose.autoFocus).toBe(true);
    }
  });

  it("clears videoError and increments videoReloadSeq on refreshAll and same-path re-select even when file metadata is unchanged", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    const seq0 = liteVideoReloadSeqOf(ctrl.store.getState());
    ctrl.onVideoError("Decode failed");
    expect(liteVideoErrorOf(ctrl.store.getState())).toBe("Decode failed");

    await ctrl.refreshAll();
    expect(liteVideoErrorOf(ctrl.store.getState())).toBeNull();
    expect(liteVideoReloadSeqOf(ctrl.store.getState())).toBe(seq0 + 1);

    ctrl.onVideoError("Transient network drop");
    ctrl.selectVideo("renders/reference/ref_vs_draft.mp4");
    expect(liteVideoErrorOf(ctrl.store.getState())).toBeNull();
    expect(liteVideoReloadSeqOf(ctrl.store.getState())).toBe(seq0 + 2);
  });

  it("reconciles compare layout and pin/mark hits from captured dimensions when layoutExact is absent", async () => {
    const server = makeServer();
    server.film.ratio = "16:9";
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();

    ctrl.openCreateNote({ x: 0.5, y: 0.8, what: "OURS · right" }, 2.0, false);
    ctrl.setDraft("Check bottom panel");
    ctrl.setInkMarks([
      {
        kind: "box",
        t: 2.0,
        pts: [
          [0.2, 0.7],
          [0.8, 0.9],
        ],
      },
    ]);
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/vstack",
        crop: null,
        strip: null,
        frames: [],
        dimensions: [1280, 1520],
      }),
    });
    await ctrl.whenFlushed();

    const saved = ctrl.store.getState().notes.find((n) => n.text === "Check bottom panel");
    expect(saved?.compareVideo?.layout).toBe("vstack");
    expect(saved?.pin?.what).toBe("OURS · bottom");
    expect(saved?.marks?.[0]?.hits?.[0]?.what).toBe("OURS · bottom");
  });

  it("ignores onVideoError when no video is selected and clears stale videoMeta on error", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });

    ctrl.onVideoError("Stray error before init");
    expect(ctrl.store.getState().video.status).toBe("none");
    expect(liteVideoErrorOf(ctrl.store.getState())).toBeNull();

    await ctrl.init();
    ctrl.onVideoMetadata(1080, 960, 12);
    expect(liteVideoReadyOf(ctrl.store.getState())).toBe(true);
    expect(liteVideoMetaOf(ctrl.store.getState())).not.toBeNull();

    ctrl.onVideoError("Decode failed");
    expect(ctrl.store.getState().video.status).toBe("error");
    expect(liteVideoReadyOf(ctrl.store.getState())).toBe(false);
    expect(liteVideoMetaOf(ctrl.store.getState())).toBeNull();
    expect(liteVideoErrorOf(ctrl.store.getState())).toBe("Decode failed");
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

    const waitBackoff = new Promise<void>((resolve) => {
      if (ctrl.store.getState().flushStatus === "backoff") {
        resolve();
        return;
      }
      const unsub = ctrl.store.subscribe((s) => {
        if (s.flushStatus === "backoff") {
          unsub();
          resolve();
        }
      });
    });

    ctrl.openCreateNote(null, 2.0, false);
    ctrl.setDraft("Reconnect note");
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/reconnect",
        crop: null,
        strip: null,
        frames: [],
        dimensions: [640, 360],
      }),
    });

    await waitBackoff;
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
        if (postAttempts === 1) {
          return new Promise<Response>((resolve) => {
            releasePost = resolve;
          });
        }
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
    await ctrl.saveCompose({
      capture: async () => ({
        img: "data:image/jpeg;base64,/9j/held",
        crop: null,
        strip: null,
        frames: [],
        dimensions: [640, 360],
      }),
    });
    await Promise.resolve();

    const flushingPromise = ctrl.whenFlushed();
    ctrl.dispose();
    expect(ctrl.store.getState().flushStatus).toBe("idle");

    releasePost(new Response("bad request", { status: 400 }));
    await flushingPromise;
    expect(notices).toHaveLength(0);
    expect(ctrl.store.getState().notes.some((n) => n.text === "In-flight note")).toBe(true);

    const waitBackoff = new Promise<void>((resolve) => {
      const unsub = ctrl.store.subscribe((s) => {
        if (s.flushStatus === "backoff") {
          unsub();
          resolve();
        }
      });
    });
    const retryRun = ctrl.flushNotes();
    await waitBackoff;
    const attemptsBeforeDispose = postAttempts;
    ctrl.dispose();
    await retryRun;
    await new Promise((r) => setTimeout(r, 40));
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    expect(postAttempts).toBe(attemptsBeforeDispose);
  });

  it("coalesces concurrent refreshAll calls without duplicate fetches", async () => {
    const server = makeServer();
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
    });
    await ctrl.init();
    const before = server.requests.length;

    const p1 = ctrl.refreshAll();
    const p2 = ctrl.refreshAll();
    expect(p1).toBe(p2);
    await Promise.all([p1, p2]);
    expect(server.requests.length - before).toBe(3);
  });

  it("does not start flushNotes or emit notices when disposed during in-flight init or refreshAll", async () => {
    const server = makeServer();
    server.failVideos = true;
    const baseFetch = makeFakeFetch(server);
    let releaseInitVideos!: () => void;
    let releaseRefreshVideos!: () => void;
    let videoFetches = 0;

    const heldFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/compare-videos") {
        videoFetches++;
        if (videoFetches === 1) {
          await new Promise<void>((resolve) => {
            releaseInitVideos = resolve;
          });
        } else if (videoFetches === 2) {
          await new Promise<void>((resolve) => {
            releaseRefreshVideos = resolve;
          });
        }
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    const storage = new MemoryStorage();
    storage.set(
      "liteUnsentNotes",
      JSON.stringify([
        {
          note: {
            id: "queued-1",
            at: "2026-01-01T00:00:00.000Z",
            t: 1,
            time: "00:01.000",
            frame: 30,
            shot: 0,
            text: "Queued before mount",
            done: false,
          },
        },
      ]),
    );
    const notices: { title: string }[] = [];
    const ctrl = createLiteController({
      fetchFn: heldFetch,
      storage,
      retryDelayMs: 60_000,
      onNotice: (n) => notices.push(n),
    });

    const initRun = ctrl.init();
    await Promise.resolve();
    ctrl.dispose();
    releaseInitVideos();
    await initRun;
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    expect(server.requests.filter((r) => r.method === "POST")).toHaveLength(0);

    const refreshRun = ctrl.refreshAll();
    await Promise.resolve();
    ctrl.dispose();
    releaseRefreshVideos();
    await refreshRun;
    expect(ctrl.store.getState().refreshing).toBe(false);
    expect(ctrl.store.getState().flushStatus).toBe("idle");
    expect(notices).toHaveLength(0);
    expect(server.requests.filter((r) => r.method === "POST")).toHaveLength(0);
  });

  it("drops stale out-of-order loadVideos failure after a newer catalog succeeds", async () => {
    const server = makeServer();
    const baseFetch = makeFakeFetch(server);
    let releaseFirstVideos!: () => void;
    let videoCalls = 0;

    const racedFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/compare-videos") {
        videoCalls++;
        if (videoCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstVideos = resolve;
          });
          return new Response("stale failure", { status: 503 });
        }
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

  it("restores create-editing with preserved draft when capture throws during saveCompose", async () => {
    const server = makeServer();
    const notices: { title: string; type?: string }[] = [];
    const ctrl = createLiteController({
      fetchFn: makeFakeFetch(server),
      storage: new MemoryStorage(),
      retryDelayMs: 5,
      onNotice: (n) => notices.push(n),
    });
    await ctrl.init();

    ctrl.openCreateNote(null, 3.0, false);
    ctrl.setDraft("Keep me on error");
    ctrl.setInkMarks([
      {
        kind: "box",
        t: 3.0,
        pts: [
          [0.1, 0.1],
          [0.3, 0.3],
        ],
      },
    ]);

    const resumed = await ctrl.saveCompose({
      capture: async () => {
        throw new Error("canvas failed");
      },
    });
    expect(resumed).toBe(false);
    expect(ctrl.store.getState().composeState.status).toBe("create-editing");
    expect(liteDraftOf(ctrl.store.getState())).toBe("Keep me on error");
    expect(liteInkMarksOf(ctrl.store.getState())).toHaveLength(1);
    expect(notices.some((n) => n.type === "error")).toBe(true);
  });
});
