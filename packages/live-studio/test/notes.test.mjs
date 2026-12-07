import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { createLiteController } from "../app/lite/store.ts";
import { noteFreeView, noteSecond, resolveNoteMedia } from "../app/notes/note-card-meta.ts";
import { createApi } from "../src/api.mjs";
import { createLiteApi } from "../src/lite-api.mjs";
import { createNotes, watchNotesFile } from "../src/notes.mjs";
import { compileTiming } from "../src/timing.mjs";

const pic = (s) => `data:image/jpeg;base64,${Buffer.from(s).toString("base64")}`;
const sent = () => ({
  note: {
    id: "abc1",
    t: 20,
    time: "00:20.000",
    shot: 2,
    text: "two moments",
    done: true,
    fixes: [{ what: "forged" }],
    marks: [
      { kind: "pen", t: 20, pts: [[0.1, 0.1]] },
      { kind: "pen", t: 23, pts: [[0.2, 0.2]] },
    ],
  },
  img: pic("main"),
  crop: pic("crop"),
  strip: pic("strip"),
  frames: [
    { t: 20, img: pic("f20") },
    { t: 23, img: pic("f23") },
  ],
});

test("a note stays on its picture when a Speed edit after it moves that picture's heard second", () => {
  const clock = compileTiming({ speeds: [{ from: 0, to: 10, rate: 2 }] }, 20);
  const voiceOnly = (s) => s;
  assert.ok(Math.abs(noteSecond({ t: 8.2, srcT: 8.2, scene: 8.2 }, voiceOnly, clock) - 4.1) < 1e-6);
  const shots = [
    { t: 0, name: "the room" },
    { t: 5, name: "a new insert" },
    { t: 8, name: "his hand" },
  ];
  const old = {
    t: 8.2,
    srcT: 8.2,
    shot: 1,
    shotName: "his hand",
    context: { shot: { into: 0.2 } },
  };
  assert.ok(Math.abs(noteSecond(old, voiceOnly, clock, shots) - 4.1) < 1e-6);
  assert.equal(noteSecond({ ...old, shotName: "gone" }, voiceOnly, clock, shots), 8.2);
});

test("a note written during a held frame stays at its own second while that frame still holds there", () => {
  const held = compileTiming({ freezes: [{ at: 0, duration: 6 }] }, 20),
    voiceOnly = (s) => s;
  assert.equal(noteSecond({ t: 0, srcT: 0, scene: 0 }, voiceOnly, held), 0);
  assert.equal(noteSecond({ t: 2, srcT: 2, scene: 0 }, voiceOnly, held), 2);
  const later = compileTiming(
    { speeds: [{ from: 0, to: 20, rate: 1 }], freezes: [{ at: 0, duration: 6 }] },
    20,
  );
  assert.equal(noteSecond({ t: 9, srcT: 9, scene: 0 }, voiceOnly, later), 0);
  assert.equal(
    noteSecond({ t: null, shot: 0, context: { shot: { into: 1.5 } } }, voiceOnly, held, [
      { t: 0, name: "a" },
    ]),
    7.5,
  );
  assert.equal(noteSecond({ t: 4, srcT: "oops" }, voiceOnly, held, []), 4);
});

test("a note keeps its frame, the pin's close-up, the seconds around it and one picture per drawn moment", () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-"));
  try {
    const notes = createNotes(dir);
    notes.add(sent(), { version: "v1" });
    const [n] = notes.read();
    assert.equal(n.img, "notes/img/abc1.jpg");
    assert.equal(n.crop, "notes/img/abc1_crop.jpg");
    assert.equal(n.strip, "notes/img/abc1_strip.jpg");
    assert.deepEqual(n.frames, [
      { t: 20, img: "notes/img/abc1_f0.jpg" },
      { t: 23, img: "notes/img/abc1_f1.jpg" },
    ]);
    for (const [file, words] of [
      ["abc1", "main"],
      ["abc1_crop", "crop"],
      ["abc1_strip", "strip"],
      ["abc1_f0", "f20"],
      ["abc1_f1", "f23"],
    ]) {
      assert.equal(readFileSync(join(dir, "notes/img", `${file}.jpg`), "utf8"), words);
      assert.equal(notes.picture(file).toString(), words);
    }
    assert.equal(n.marks.length, 2);
    assert.equal(n.version, "v1");
    assert.equal(n.done, undefined, "what was done to a note is the server's to say");
    assert.equal(n.fixes, undefined);

    notes.add(sent(), { version: "v1" });
    assert.equal(notes.read().length, 1, "a retry after a lost answer isn't a second note");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a note keeps the reference pictures the creator pasted, in the order pasted", () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-"));
  try {
    const notes = createNotes(dir);
    notes.add({ note: { id: "ref1", t: 3, text: "like this" }, refs: [pic("r0"), pic("r1")] }, {});
    const [n] = notes.read();
    assert.deepEqual(n.refs, ["notes/img/ref1_r0.jpg", "notes/img/ref1_r1.jpg"]);
    assert.equal(notes.picture("ref1_r1").toString(), "r1");
    notes.add({ note: { id: "bare", t: 4, text: "x", refs: ["../../etc/x"] } }, {});
    assert.equal(
      notes.read()[1].refs,
      undefined,
      "what a note's pictures are is the server's to say",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("× moves a note aside and undo brings it back with the words it had", () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-"));
  try {
    const notes = createNotes(dir);
    notes.add(sent(), {});
    notes.change("abc1", { remove: true });
    assert.equal(notes.read().length, 0);
    assert.ok(existsSync(join(dir, "notes/deleted.jsonl")));
    notes.change("abc1", { restore: true, text: "two moments, edited" });
    const [n] = notes.read();
    assert.equal(n.text, "two moments, edited");
    assert.equal(n.img, "notes/img/abc1.jpg");
    assert.equal(readFileSync(join(dir, "notes/deleted.jsonl"), "utf8"), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveNoteMedia serves persisted /api/note-img URLs (the pasted pictures too) for both open and done notes, falls back to unsent data URLs, and handles missing images", () => {
  const openSaved = {
    id: "mw9jknxt",
    done: false,
    img: "notes/img/mw9jknxt.jpg",
    crop: "notes/img/mw9jknxt_crop.jpg",
  };
  assert.deepEqual(resolveNoteMedia(openSaved, []), {
    thumb: "/api/note-img/mw9jknxt.jpg",
    crop: "/api/note-img/mw9jknxt_crop.jpg",
    refs: [],
    after: null,
    noAfterReason: null,
    afterCam: null,
    afterTime: null,
  });

  const doneSaved = { id: "mw3t3iip", done: true, img: "notes/img/mw3t3iip.jpg" };
  assert.deepEqual(resolveNoteMedia(doneSaved, []), {
    thumb: "/api/note-img/mw3t3iip.jpg",
    crop: null,
    refs: [],
    after: null,
    noAfterReason: null,
    afterCam: null,
    afterTime: null,
  });

  const withAfter = {
    id: "fx1234",
    done: true,
    img: "notes/img/fx1234.jpg",
    fixes: [
      {
        at: 1000,
        what: "Moved bench",
        after: "notes/img/fx1234_fix0.png",
        t: 4.5,
        cam: { p: [1, 2, 3], l: [4, 5, 6], fov: 50 },
      },
    ],
  };
  assert.deepEqual(resolveNoteMedia(withAfter, []), {
    thumb: "/api/note-img/fx1234.jpg",
    crop: null,
    refs: [],
    after: "/api/note-img/fx1234_fix0.png",
    noAfterReason: null,
    afterCam: { p: [1, 2, 3], l: [4, 5, 6], fov: 50 },
    afterTime: 4.5,
  });

  const withReasonOnly = {
    id: "fx5678",
    done: true,
    fixes: [
      { at: 2000, what: "Audio gain fix", noAfterReason: "Audio-only change; frame unchanged" },
    ],
  };
  assert.deepEqual(resolveNoteMedia(withReasonOnly, []), {
    thumb: null,
    crop: null,
    refs: [],
    after: null,
    noAfterReason: "Audio-only change; frame unchanged",
    afterCam: null,
    afterTime: null,
  });

  const unsentOnly = { id: "new123", done: false };
  const queue = [
    {
      note: unsentOnly,
      img: "data:image/jpeg;base64,/9j/main",
      crop: "data:image/jpeg;base64,/9j/crop",
      refs: ["data:image/jpeg;base64,/9j/ref"],
    },
  ];
  assert.deepEqual(resolveNoteMedia(unsentOnly, queue), {
    thumb: "data:image/jpeg;base64,/9j/main",
    crop: "data:image/jpeg;base64,/9j/crop",
    refs: ["data:image/jpeg;base64,/9j/ref"],
    after: null,
    noAfterReason: null,
    afterCam: null,
    afterTime: null,
  });
  assert.deepEqual(
    resolveNoteMedia(
      { id: "sent1", refs: ["notes/img/sent1_r0.jpg", "notes/img/sent1_r1.jpg"] },
      [],
    ).refs,
    ["/api/note-img/sent1_r0.jpg", "/api/note-img/sent1_r1.jpg"],
  );

  assert.deepEqual(resolveNoteMedia({ id: "bare1", done: false }, []), {
    thumb: null,
    crop: null,
    refs: [],
    after: null,
    noAfterReason: null,
    afterCam: null,
    afterTime: null,
  });
});

test("notes HTTP endpoints immediately emit 'notes' SSE event and expose x-note-numbers without changing body", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-api-"));
  try {
    const notes = createNotes(dir);
    let synced = 0;
    const sent = [];
    const app = createApi(
      {
        dir,
        PROJECT: dir,
        notes,
        stamp: async () => ({ version: "v1" }),
        syncNotes: () => {
          synced += 1;
        },
        openRead: () => {
          throw new Error("unused");
        },
        PUBLIC: dir,
        LITE: dir,
      },
      {
        page: { dir, html: () => "<!doctype html><head></head>", error: () => null },
        events: new Set(),
        send: (kind) => sent.push(kind),
      },
    );

    const post = (path, body) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const add1 = await post("/api/notes", {
      note: {
        id: "n1",
        t: 1,
        time: "00:01.000",
        shot: 0,
        text: "first",
        at: "2026-11-14T10:00:01.000Z",
      },
    });
    assert.equal(add1.status, 200);
    assert.deepEqual(sent, ["notes"]);
    assert.equal(synced, 1);

    await post("/api/notes", {
      note: {
        id: "n2",
        t: 2,
        time: "00:02.000",
        shot: 0,
        text: "second",
        at: "2026-11-14T10:00:02.000Z",
      },
    });
    await post("/api/notes", {
      note: {
        id: "n3",
        t: 3,
        time: "00:03.000",
        shot: 0,
        text: "third",
        at: "2026-11-14T10:00:03.000Z",
      },
    });
    notes.change("n2", { remove: true });
    assert.deepEqual(notes.change("n1", { claim: true }), { ok: true });

    sent.length = 0;
    assert.equal((await post("/notes/n1", { fix: { rating: 8 } })).status, 200);
    assert.deepEqual(sent, ["notes"]);

    sent.length = 0;
    assert.equal((await post("/api/notes/missing", { approve: true })).status, 409);
    assert.deepEqual(sent, []);

    const listRes = await app.request("/api/notes");
    assert.equal(listRes.status, 200);
    assert.deepEqual(
      (await listRes.json()).map((x) => x.id),
      ["n1", "n3"],
    );
    assert.deepEqual(JSON.parse(listRes.headers.get("x-note-numbers") ?? "{}"), { n1: 1, n3: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("watchNotesFile detects atomic rename writes even before file exists and suppresses duplicates", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-watch-"));
  const file = join(dir, "notes", "notes.jsonl");
  mkdirSync(join(dir, "notes"), { recursive: true });
  let hits = 0;
  const w = watchNotesFile(
    file,
    () => {
      hits += 1;
    },
    { debounceMs: 25 },
  );
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, '{"id":"a","t":1,"text":"hi","shot":0,"time":"00:01.000"}\n');
    renameSync(tmp, file);
    for (let i = 0; i < 40 && hits < 1; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hits, 1);

    writeFileSync(tmp, '{"id":"a","t":1,"text":"hi","shot":0,"time":"00:01.000"}\n');
    renameSync(tmp, file);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(hits, 1);

    writeFileSync(tmp, '{"id":"b","t":2,"text":"two","shot":0,"time":"00:02.000"}\n');
    renameSync(tmp, file);
    w.sync();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(hits, 1);
  } finally {
    w.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("noteFreeView extracts free-camera pose from cam.world and falls back to cam.line fields", () => {
  assert.equal(
    noteFreeView({ freeCam: false, cam: { world: { p: [1, 2, 3], l: [4, 5, 6] } } }),
    null,
  );
  assert.equal(noteFreeView({ freeCam: true }), null);

  assert.deepEqual(
    noteFreeView({
      freeCam: true,
      cam: {
        shot: 0,
        line: "p: [1, 2, 3], l: [4, 5, 6], fov: 42.5, roll: -0.25, wave: 1.5",
        world: { p: [1, 2, 3], l: [4, 5, 6], fov: 42.5, roll: -0.25, wave: 1.5 },
      },
    }),
    { p: [1, 2, 3], l: [4, 5, 6], fov: 42.5, roll: -0.25, wave: 1.5 },
  );

  assert.deepEqual(
    noteFreeView({
      freeCam: true,
      cam: {
        shot: 0,
        line: "p: [V(0, 0, 0), V(0, 0, 0)], l: [V(1, 1, 1), V(1, 1, 1)], fov: 68, roll: 0.15, wave: 0.8",
        world: { p: [11.2, 4.5, 19.8], l: [14.1, 2.0, 12.6] },
      },
    }),
    { p: [11.2, 4.5, 19.8], l: [14.1, 2.0, 12.6], fov: 68, roll: 0.15, wave: 0.8 },
  );

  assert.deepEqual(
    noteFreeView({
      freeCam: true,
      cam: {
        shot: 0,
        line: 'p: [1, 2, 3], l: [4, 5, 6], fov: 40, focus: {"target":"roll: 1 wave: 2","offset":[0,0.25,0]}',
        world: {
          p: [1, 2, 3],
          l: [4, 5, 6],
          fov: 40,
          bob: 0.75,
          fstop: 2.825,
          focus: { target: "roll: 1 wave: 2", offset: [0, 0.25, 0] },
          handheld: { preset: "HANDYCAM_RUN", amount: 1.3 },
        },
      },
    }),
    {
      p: [1, 2, 3],
      l: [4, 5, 6],
      fov: 40,
      bob: 0.75,
      fstop: 2.825,
      focus: { target: "roll: 1 wave: 2", offset: [0, 0.25, 0] },
      handheld: { preset: "HANDYCAM_RUN", amount: 1.3 },
    },
  );
});

test("an AI question without text rejects afterData without writing an orphaned file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-blank-fix-"));
  try {
    const notes = createNotes(dir);
    notes.add({
      note: {
        id: "abc1",
        t: 2,
        time: "00:02.000",
        shot: 0,
        text: "first",
        at: "2026-11-14T10:00:00.000Z",
      },
    });
    const blankAsk = {
      fix: { ask: true, what: "   ", afterData: "data:image/png;base64,iVBORw0KGgo=" },
    };
    const r = notes.change("abc1", blankAsk);
    assert.equal(r.ok, false);
    assert.match(r.why, /question needs words/);
    assert.equal(existsSync(join(dir, "notes/img/abc1_fix0.png")), false);

    const app = createApi(
      { notes, dir, PUBLIC: dir, syncNotes: () => {}, stamp: async () => 1 },
      { page: () => "", events: [], send: () => {} },
    );
    const res = await app.request("/api/notes/abc1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(blankAsk),
    });
    assert.equal(res.ok, false);
    assert.equal(existsSync(join(dir, "notes/img/abc1_fix0.png")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Lite idempotency/offline/delete races, malformed UTF-8 archive restore, SQLite lock, parallel claim, and review/feedback invariants", async (t) => {
  const mem = () => {
    const m = new Map();
    return {
      get: (k) => m.get(k) ?? null,
      keys: () => [...m.keys()],
      set: (k, v) => (m.set(k, v), true),
      remove: (k) => m.delete(k),
    };
  };
  const d1 = mkdtempSync(join(tmpdir(), "notes-replay-"));
  t.after(() => rmSync(d1, { recursive: true, force: true }));
  const n1 = createNotes(d1);
  n1.add({ note: { id: "cut1", t: 2, text: "Cut later" }, img: pic("Orig") });
  n1.add({ note: { id: "cut1", t: 2, text: "Replay" }, img: pic("Replay") });
  assert.equal(n1.picture("cut1").toString(), "Orig");
  const lApi = createLiteApi({ projectDir: d1, notes: n1, page: { dir: d1, html: () => "" } });
  const keys = [];
  const client = createLiteController({
    retryDelayMs: 2,
    fetchFn: async (u, o) => {
      const res = await lApi.request(u, o);
      if (u === "/api/notes/cut1" && o?.method === "POST") {
        keys.push(new Headers(o.headers).get("idempotency-key"));
        if (keys.length === 1) throw Error("lost");
      }
      return res;
    },
  });
  const [row] = await client.loadNotes();
  client.answerNote(row, "Yes");
  await client.whenFlushed();
  client.answerNote(n1.read()[0], "Yes");
  await client.whenFlushed();
  client.dispose();
  assert.deepEqual(
    n1.read()[0].asks.map((a) => a.text),
    ["Yes", "Yes"],
  );
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);

  const storage = mem();
  storage.set(
    "liteUnsentNotes",
    JSON.stringify([
      {
        note: {
          id: "pend",
          text: "Draft",
          t: 1,
          time: "00:01.000",
          frame: 30,
          shot: 0,
          at: "2026-11-30T00:00:00Z",
        },
        crop: "data:image/jpeg;base64,/9j/crop",
      },
    ]),
  );
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  let firstReqs = 0;
  const cA = createLiteController({
    storage,
    fetchFn: async (u, o) => {
      if (u === "/api/notes" && o?.method === "POST" && ++firstReqs === 1) {
        entered.resolve();
        await release.promise;
        return new Response(null, { status: 413 });
      }
      return lApi.request(u, o);
    },
  });
  const cB = createLiteController({ storage, fetchFn: (u, o) => lApi.request(u, o) });
  const fl = cA.flushNotes();
  await entered.promise;
  cB.removeNote((await cB.loadNotes()).find((x) => x.id === "pend"));
  await cB.whenFlushed();
  release.resolve();
  await fl;
  cA.dispose();
  cB.dispose();
  assert.equal(n1.change("pend", { restore: true }).ok, true);

  const archive = join(d1, "notes/deleted.jsonl");
  const badRow = { id: "utf1", text: "Orig", t: 1, time: "00:01.000", shot: 0 };
  const dmg = Buffer.from(
    JSON.stringify({ ...badRow, text: String.fromCharCode(0xff) }) + "\r\n",
    "latin1",
  );
  writeFileSync(archive, Buffer.concat([dmg, Buffer.from(JSON.stringify(badRow) + "\r\n")]));
  assert.equal(n1.change("utf1", { restore: true }).ok, true);
  assert.deepEqual(readFileSync(archive), dmg);

  const srcUrl = new URL("../src/notes.mjs", import.meta.url).href;
  const code = `import { createNotes } from ${JSON.stringify(srcUrl)}; const n = createNotes(process.argv[1]); console.log(JSON.stringify(n.change("cut1",{claim:true})));`;
  const claims = await Promise.all(
    [0, 1].map(async () =>
      JSON.parse(
        (await promisify(execFile)(process.execPath, ["-e", code, d1], { timeout: 10_000 })).stdout,
      ),
    ),
  );
  assert.equal(claims.filter((c) => c.ok).length, 1);

  const lock = new Database(join(d1, ".studio/notes-write.sqlite"));
  lock.run("BEGIN IMMEDIATE");
  let busy;
  try {
    busy = await lApi.request("/api/notes/cut1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ again: "Reply" }),
    });
  } finally {
    lock.run("ROLLBACK");
    lock.close();
  }
  assert.equal(busy.status, 503);

  const api2 = createApi(
    { notes: n1, dir: d1, PUBLIC: d1, stamp: async () => ({ version: "v1" }) },
    { page: () => "", events: [], send: () => {} },
  );
  const post2 = (p, b) =>
    api2.request(p, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(b),
    });
  assert.equal(
    (await post2("/api/notes/cut1", { fix: { rating: 12, afterData: pic("x") } })).status,
    400,
  );
  const claimedAt = n1.read().find((r) => r.id === "cut1").claimedAt;
  assert.equal(
    (await post2("/api/notes/cut1", { fix: { rating: 0, afterData: pic("x"), claimedAt } })).status,
    200,
  );
  const fixAt = n1
    .read()
    .find((r) => r.id === "cut1")
    .fixes.at(-1).at;
  assert.equal((await post2("/api/notes/cut1", { review: { fixAt, rating: 0 } })).status, 400);
  assert.equal(
    (await post2("/api/notes/cut1", { review: { fixAt, rating: 8, template: "closer-to-ref" } }))
      .status,
    200,
  );
  const reviewed = n1.read().find((r) => r.id === "cut1");
  assert.equal(reviewed.state, "open");
  assert.equal(reviewed.asks.at(-1).text, "Review: 8/10. More like ref.");
  assert.equal(
    (await post2("/api/notes", { note: { id: "bad", t: 1, text: "x", types: ["voice"] } })).status,
    400,
  );
  assert.equal(
    (
      await post2("/api/notes", {
        note: {
          id: "typed1",
          t: 1,
          text: "Umbrella",
          types: ["transition"],
          rating: 8,
          refDirection: "more",
          keyAction: true,
        },
      })
    ).status,
    200,
  );
});

test("watchNotesFile ignores file changes after close and allows idempotent close/sync", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notes-watch-close-"));
  const file = join(dir, "notes", "notes.jsonl");
  mkdirSync(join(dir, "notes"), { recursive: true });
  let hits = 0;
  const w = watchNotesFile(
    file,
    () => {
      hits += 1;
    },
    { debounceMs: 20 },
  );
  try {
    writeFileSync(
      file,
      '{"id":"pending","t":1,"text":"before close","shot":0,"time":"00:01.000"}\n',
    );
    await new Promise((r) => setTimeout(r, 5));
    w.close();
    assert.doesNotThrow(() => {
      w.close();
      w.sync();
    });
    writeFileSync(file, '{"id":"late","t":1,"text":"after close","shot":0,"time":"00:01.000"}\n');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(hits, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
