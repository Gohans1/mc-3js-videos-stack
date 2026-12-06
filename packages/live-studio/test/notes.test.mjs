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
import {
  noteFreeView,
  noteNumberMap,
  noteRangePill,
  noteSecond,
  noteShotTitle,
  pinShortLabel,
  resolveNoteMedia,
} from "../app/notes/note-card-meta.ts";
import { spanFade } from "../app/notes/pinfade.ts";
import { createApi } from "../src/api.mjs";
import { createLiteApi } from "../src/lite-api.mjs";
import { createNotes, watchNotesFile } from "../src/notes.mjs";
import { compileTiming } from "../src/timing.mjs";

const pic = (s) => `data:image/jpeg;base64,${Buffer.from(s).toString("base64")}`;
const memoryStorage = () => {
  const values = new Map();
  return {
    get: (key) => values.get(key) ?? null,
    keys: () => [...values.keys()],
    set: (key, value) => {
      values.set(key, value);
      return true;
    },
    remove: (key) => values.delete(key),
  };
};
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

test("Lite retries a committed reply without appending it again", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lite-note-replay-"));
  const notes = createNotes(dir);
  notes.add({ note: { id: "cut1", t: 2, text: "Cut later" } });
  const api = createLiteApi({ projectDir: dir, notes, page: { dir, html: () => "" } });
  const keys = [];
  const client = createLiteController({
    retryDelayMs: 2,
    fetchFn: async (url, options) => {
      const response = await api.request(url, options);
      if (url === "/api/notes/cut1" && options?.method === "POST") {
        assert.equal(response.status, 200);
        keys.push(new Headers(options.headers).get("idempotency-key"));
        if (keys.length === 1) throw Error("Response lost after commit");
      }
      return response;
    },
  });
  t.after(() => {
    client.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  const [note] = await client.loadNotes();
  assert.equal(client.answerNote(note, "Yes"), true);
  await client.whenFlushed();
  assert.equal(client.answerNote(notes.read()[0], "Yes"), true);
  await client.whenFlushed();
  assert.deepEqual(
    notes.read()[0].asks.map((ask) => ask.text),
    ["Yes", "Yes"],
  );
  assert.equal(keys.length, 3);
  assert.match(keys[0], /^"[\da-f]{32}"$/);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});

for (const sameNote of [false, true]) {
  test(`Lite retains offline replies from both tabs on ${sameNote ? "one note" : "different notes"}`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "lite-offline-tabs-"));
    const storage = memoryStorage();
    const notes = createNotes(dir);
    for (const id of ["one", "two"]) notes.add({ note: { id, t: 1, text: id } });
    const api = createLiteApi({ projectDir: dir, notes, page: { dir, html: () => "" } });
    const bothAttempted = Promise.withResolvers();
    let online = false,
      blocked = 0;
    const open = () =>
      createLiteController({
        storage,
        retryDelayMs: 60_000,
        fetchFn: async (url, options) => {
          if (!online && options?.method === "POST") {
            if (++blocked === 2) bothAttempted.resolve();
            return new Response(null, { status: 503 });
          }
          return api.request(url, options);
        },
      });
    const first = open(),
      second = open();
    let restored;
    t.after(() => {
      first.dispose();
      second.dispose();
      restored?.dispose();
      rmSync(dir, { recursive: true, force: true });
    });
    const [left] = await first.loadNotes();
    const otherNotes = await second.loadNotes();
    assert.equal(first.answerNote(left, "First reply"), true);
    assert.equal(second.answerNote(otherNotes[sameNote ? 0 : 1], "Second reply"), true);
    await bothAttempted.promise;
    first.dispose();
    second.dispose();
    online = true;
    restored = open();
    await restored.flushNotes();
    const [one, two] = notes.read().map((row) => (row.asks ?? []).map((ask) => ask.text));
    assert.deepEqual(one.toSorted(), sameNote ? ["First reply", "Second reply"] : ["First reply"]);
    assert.deepEqual(two, sameNote ? [] : ["Second reply"]);
    assert.deepEqual(
      storage.keys().filter((key) => key.startsWith("liteUnsentEdits")),
      [],
    );
  });
}

for (const status of [200, 413]) {
  test(`Lite deletion survives a delayed create response of ${status} in another tab`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "lite-order-create-delete-"));
    const notes = createNotes(dir);
    const api = createLiteApi({ projectDir: dir, notes, page: { dir, html: () => "" } });
    const storage = memoryStorage();
    storage.set(
      "liteUnsentNotes",
      JSON.stringify([
        {
          note: {
            id: "pending",
            text: "Saved draft",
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
    let firstRequests = 0;
    const first = createLiteController({
      storage,
      fetchFn: async (url, options) => {
        if (url === "/api/notes" && options?.method === "POST") {
          if (++firstRequests === 1) {
            entered.resolve();
            await release.promise;
            if (status === 413) return new Response(null, { status });
          }
        }
        return api.request(url, options);
      },
    });
    const second = createLiteController({
      storage,
      fetchFn: (url, options) => api.request(url, options),
    });
    t.after(() => {
      first.dispose();
      second.dispose();
      rmSync(dir, { recursive: true, force: true });
    });
    const sending = first.flushNotes();
    try {
      await entered.promise;
      const [note] = await second.loadNotes();
      second.removeNote(note);
      await second.whenFlushed();
    } finally {
      release.resolve();
      await sending;
    }
    assert.deepEqual(await second.loadNotes(), []);
    assert.equal(firstRequests, 1);
    assert.equal(notes.change("pending", { restore: true }).ok, true);
    assert.equal(notes.read()[0].text, "Saved draft");
  });
}

test("replaying note creation preserves archived state and original media", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "note-create-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const notes = createNotes(dir);
  const add = (words) => notes.add({ note: { id: "cut1", t: 2, text: words }, img: pic(words) });
  add("Original");
  add("Replayed");
  assert.equal(notes.picture("cut1").toString(), "Original");
  assert.equal(notes.change("cut1", { remove: true }).ok, true);
  add("Replayed");
  assert.deepEqual(notes.read(), []);
  assert.equal(notes.change("cut1", { restore: true }).ok, true);
  assert.equal(notes.read()[0].text, "Original");
  assert.equal(notes.picture("cut1").toString(), "Original");
});

test("restoring an archived note preserves malformed UTF-8 lines with the same ID", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "note-archive-bytes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const notes = createNotes(dir);
  const archive = join(dir, "notes", "deleted.jsonl");
  for (const byte of [0x80, 0xc0, 0xff]) {
    for (const ending of ["\n", "\r\n"]) {
      for (const before of [false, true]) {
        const id = `note${byte}${Number(before)}${ending.length}`;
        const row = { id, text: "Original", t: 1, time: "00:01.000", shot: 0 };
        const damaged = Buffer.from(
          JSON.stringify({ ...row, text: String.fromCharCode(byte) }) + ending,
          "latin1",
        );
        const valid = Buffer.from(JSON.stringify(row) + ending);
        writeFileSync(archive, Buffer.concat(before ? [damaged, valid] : [valid, damaged]));
        assert.equal(notes.change(id, { restore: true }).ok, true);
        assert.deepEqual(readFileSync(archive), damaged);
        assert.equal(notes.read().find((note) => note.id === id).text, "Original");
      }
    }
  }
});

test("two Bun processes cannot both claim the same note or restart its clock", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "notes-parallel-claim-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const notes = createNotes(dir);
  notes.add({ note: { id: "cut1", t: 2, time: "00:02.000", shot: 0, text: "Cut later" } });

  const src = new URL("../src/notes.mjs", import.meta.url).href;
  const code = `import { createNotes } from ${JSON.stringify(src)};
    const notes = createNotes(process.argv[1]);
    const result = notes.change("cut1", {claim:true});
    console.log(JSON.stringify({result, startedAt: notes.read()[0].claimedAt}));`;
  const run = promisify(execFile);
  const claims = await Promise.all(
    [0, 1].map(async () => {
      const { stdout } = await run(process.execPath, ["-e", code, dir], { timeout: 10_000 });
      return JSON.parse(stdout);
    }),
  );
  const won = claims.filter((claim) => claim.result.ok);
  const refused = claims.filter((claim) => !claim.result.ok);
  assert.equal(won.length, 1);
  assert.match(refused[0].result.why, /already being fixed/);
  assert.ok(Number.isFinite(Date.parse(won[0].startedAt)));
  assert.equal(refused[0].startedAt, won[0].startedAt);
  assert.equal(notes.read()[0].claimedAt, won[0].startedAt);

  assert.deepEqual(notes.change("cut1", { remove: true }), { ok: true });
  assert.deepEqual(notes.change("cut1", { restore: true }), { ok: true });
  assert.equal(notes.read()[0].state, "open");
  assert.equal(notes.read()[0].claimedAt, undefined);
});

for (const studio of ["Live Studio", "Live Studio Lite"]) {
  test(`${studio} distinguishes a busy Notes store from a conflicting edit`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "busy-note-write-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const records = createNotes(dir);
    records.add({ note: { id: "cut1", t: 2, time: "00:02.000", shot: 0, text: "Cut later" } });
    const app =
      studio === "Live Studio"
        ? createApi(
            { notes: records, dir, PUBLIC: dir },
            { page: () => "", events: [], send: () => {} },
          )
        : createLiteApi({ projectDir: dir, page: { dir, html: () => "" } });
    const reply = (id) =>
      app.request(`/api/notes/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ again: "Keep this reply" }),
      });

    using lock = new Database(join(dir, ".studio/notes-write.sqlite"));
    lock.run("BEGIN IMMEDIATE");
    try {
      assert.equal((await reply("cut1")).status, 503);
      assert.equal(records.read()[0].asks, undefined);
    } finally {
      lock.run("ROLLBACK");
    }
    assert.equal((await reply("missing")).status, 409);
    assert.equal((await reply("cut1")).status, 200);
    assert.deepEqual(
      records.read()[0].asks.map((ask) => ask.text),
      ["Keep this reply"],
    );
  });

  test(`${studio} saves a review against the displayed fix only`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "reviewed-notes-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const records = createNotes(dir);
    records.add({ note: { id: "cut1", t: 2, time: "00:02.000", shot: 0, text: "Cut later" } });
    const app =
      studio === "Live Studio"
        ? createApi(
            { notes: records, dir, PUBLIC: dir },
            { page: () => "", events: [], send: () => {} },
          )
        : createLiteApi({ projectDir: dir, page: { dir, html: () => "" } });
    const post = (change) =>
      app.request("/api/notes/cut1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });

    const afterData = pic("rated-fix");
    assert.equal((await post({ fix: { rating: 12, afterData } })).status, 400);
    assert.equal(records.read()[0].fixes, undefined);
    const unclaimed = await post({ fix: { rating: 9, afterData } });
    assert.equal(unclaimed.status, 409);
    assert.match(await unclaimed.text(), /claim this note first/);
    assert.equal(existsSync(join(dir, "notes/img/cut1_fix0.jpg")), false);

    const claims = await Promise.all([post({ claim: true }), post({ claim: true })]);
    assert.deepEqual(claims.map((response) => response.status).toSorted(), [200, 409]);
    const originalClaim = records.read()[0].claimedAt;
    assert.equal((await post({ release: true })).status, 200);
    assert.equal(records.read()[0].claimedAt, undefined);
    await Bun.sleep(2);
    assert.equal((await post({ claim: true })).status, 200);
    const [fixing] = await (await app.request("/api/notes")).json();
    assert.equal(fixing.state, "fixing");
    assert.ok(Number.isFinite(Date.parse(fixing.claimedAt)));
    assert.notEqual(fixing.claimedAt, originalClaim);
    const stale = await post({ fix: { rating: 9, afterData, claimedAt: originalClaim } });
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /claim changed/);
    assert.equal((await post({ claim: true, fix: { rating: 9, afterData } })).status, 409);
    const scoreless = await post({ fix: { what: "Cut one frame later", afterData } });
    assert.equal(scoreless.status, 409);
    assert.match(await scoreless.text(), /AI self-score/);
    assert.equal(existsSync(join(dir, "notes/img/cut1_fix0.jpg")), false);
    const [unchanged] = records.read();
    assert.equal(unchanged.state, "fixing");
    assert.equal(unchanged.claimedAt, fixing.claimedAt);
    assert.equal(unchanged.fixes, undefined);

    assert.equal(
      (await post({ fix: { rating: 0, afterData, claimedAt: fixing.claimedAt } })).status,
      200,
    );
    const fixAt = records.read()[0].fixes[0].at;
    assert.equal((await post({ review: { fixAt, rating: 0 } })).status, 400);
    assert.equal((await post({ review: { fixAt, rating: 11 } })).status, 400);
    assert.equal((await post({ review: { fixAt, rating: 8, template: "unknown" } })).status, 400);
    assert.equal((await post({ review: { fixAt: "stale", rating: 10 } })).status, 409);
    assert.equal(records.read()[0].state, "check");

    assert.equal(
      (await post({ review: { fixAt, rating: 8, template: "closer-to-ref" } })).status,
      200,
    );
    const [returned] = await (await app.request("/api/notes")).json();
    assert.equal(returned.state, "open");
    assert.equal(returned.claimedAt, undefined);
    assert.deepEqual(returned.fixes[0].work, {
      startedAt: fixing.claimedAt,
      elapsedMs: Date.parse(fixAt) - Date.parse(fixing.claimedAt),
    });
    assert.equal(returned.fixes[0].rating, 0);
    assert.equal(returned.fixes[0].after, "notes/img/cut1_fix0.jpg");
    assert.equal(readFileSync(join(dir, returned.fixes[0].after), "utf8"), "rated-fix");
    assert.equal(returned.fixes[0].review.rating, 8);
    assert.equal(returned.fixes[0].review.template, "closer-to-ref");
    assert.equal(returned.asks[0].text, "Review: 8/10. More like ref.");
    assert.equal((await post({ review: { fixAt, rating: 10 } })).status, 409);
    assert.deepEqual(records.read(), [returned]);
  });

  test(`${studio} validates combined feedback and preserves it through editing and restoring`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "typed-notes-"));
    try {
      const app =
        studio === "Live Studio"
          ? createApi(
              { notes: createNotes(dir), dir, PUBLIC: dir, stamp: async () => ({ version: "v1" }) },
              { page: () => "", events: [], send: () => {} },
            )
          : createLiteApi({ projectDir: dir, page: { dir, html: () => "" } });
      const post = (path, body) =>
        app.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const path = "/api/notes";
      const note = {
        id: "cut1",
        t: 2,
        time: "00:02.000",
        shot: 0,
        text: "Cut on the umbrella opening",
      };
      const feedback = {
        types: ["transition", "camera-movement"],
        rating: 8,
        refDirection: "more",
        keyAction: true,
      };
      const compareVideo = {
        path: "renders/clip.mp4",
        category: "render",
        layout: "single",
        duration: 55,
      };
      for (const invalid of [
        { type: "voice" },
        { types: ["normal"] },
        { types: ["acting", "acting"] },
        { types: ["transition", "voice"] },
        { types: "lighting" },
        { rating: 0 },
        { rating: 11 },
        { rating: 8.5 },
        { rating: "8" },
        { refDirection: "both" },
        { keyAction: "true" },
        { compareVideo: { ...compareVideo, duration: 0 } },
      ]) {
        const response = await post(path, { note: { ...note, ...invalid } });
        assert.equal(response.status, 400, JSON.stringify(invalid));
      }
      assert.equal(
        (await post(path, { note: { ...note, ...feedback, compareVideo } })).status,
        200,
      );
      assert.equal(
        (await post(path, { note: { ...note, id: "sfx1", type: "sfx", text: "Add SFX" } })).status,
        200,
      );
      assert.equal(
        (await post(path, { note: { ...note, id: "old1", text: "Picture note" } })).status,
        200,
      );
      assert.equal(
        (await post(path, { note: { ...note, id: "normal1", type: "normal" } })).status,
        200,
      );

      const notePath = `${path}/${note.id}`;
      assert.equal((await post(notePath, { claim: true })).status, 200);
      assert.equal((await post(notePath, { fix: { rating: 8 } })).status, 200);
      assert.equal((await post(notePath, { approve: true })).status, 200);
      assert.equal((await post(notePath, { text: "Cut one frame later" })).status, 200);
      assert.equal((await post(notePath, { remove: true })).status, 200);
      assert.equal((await post(notePath, { restore: true })).status, 200);

      const rows = await (await app.request(path)).json();
      const restored = rows.find((row) => row.id === note.id);
      assert.deepEqual(
        {
          types: restored.types,
          rating: restored.rating,
          refDirection: restored.refDirection,
          keyAction: restored.keyAction,
        },
        feedback,
      );
      assert.equal(restored.type, undefined);
      assert.deepEqual(restored.compareVideo, compareVideo);
      assert.equal(restored.text, "Cut one frame later");
      assert.equal(restored.state, "open");
      assert.equal(rows.find((row) => row.id === "sfx1").type, "sfx");
      assert.equal(rows.find((row) => row.id === "old1").type, undefined);
      assert.equal(rows.find((row) => row.id === "normal1").type, "normal");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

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
  for (const rate of [0.5, 1, 2]) {
    for (const source of [0, 1.25, 5]) {
      for (const duration of [0.25, 1, 7]) {
        const start = source / rate;
        const clock = compileTiming(
          {
            speeds: [{ from: 0, to: 20, rate }],
            freezes: [{ at: source, duration }],
          },
          20,
        );
        for (const fraction of [0, 0.125, 0.5, 0.875]) {
          const t = start + duration * fraction;
          assert.equal(
            noteSecond({ t, scene: source }, (s) => s, clock),
            t,
          );
        }
        const outside = start + duration + 0.5;
        assert.equal(
          noteSecond({ t: outside, scene: source }, (s) => s, clock),
          start,
        );
      }
    }
  }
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

test("note card metadata helpers format shot titles, strip file provenance from pin chips, and extract valid In-to-Out ranges", () => {
  assert.deepEqual(noteShotTitle(3, "side of the bed: up, and to the door"), {
    primary: "Shot 3",
    secondary: "side of the bed: up, and to the door",
    full: "Shot 3 · side of the bed: up, and to the door",
  });
  assert.deepEqual(noteShotTitle(21, "   "), {
    primary: "Shot 21",
    secondary: null,
    full: "Shot 21",
  });

  assert.equal(pinShortLabel("silverfish (src/silverfish.ts, game model)"), "silverfish");
  assert.equal(pinShortLabel("chair (pack/pick.py, choices.json)"), "chair");
  assert.equal(pinShortLabel("phòng"), "phòng");
  assert.equal(pinShortLabel("(unknown)"), "(unknown)");
  assert.equal(pinShortLabel(""), null);

  assert.deepEqual(noteRangePill({ range: [12.5, 16.2] }), [12.5, 16.2]);
  assert.equal(
    noteRangePill({ marks: [{ kind: "pen", t: 12.5, pts: [[0.1, 0.1]] }], range: [12.5, 16.2] }),
    null,
  );
  assert.equal(noteRangePill({ range: [16.2, 12.5] }), null);
});

test("spanFade holds 1 inside a drawn span, fades out over NOTE_FADE*rate after it, and returns 0 when distant", () => {
  assert.equal(spanFade(null, 5, 1), 0);
  assert.equal(spanFade([20, 23], 5, 1), 0);
  assert.equal(spanFade([20, 23], 19.96, 1), 1);
  assert.equal(spanFade([20, 23], 21.5, 1), 1);
  assert.ok(spanFade([20, 23], 24.5, 1) > 0 && spanFade([20, 23], 24.5, 1) < 1);
  assert.equal(spanFade([20, 23], 27, 1), 0);
});

test("noteNumberMap uses server numbers to preserve deleted gaps and falls back cleanly", () => {
  const notes = [{ id: "a" }, { id: "c" }];
  assert.deepEqual(noteNumberMap(notes, '{"a":1,"c":3}'), { a: 1, c: 3 });
  assert.deepEqual(noteNumberMap(notes, null), { a: 1, c: 2 });
  assert.deepEqual(noteNumberMap(notes, "not-json"), { a: 1, c: 2 });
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

    const add1 = await app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        note: {
          id: "n1",
          t: 1,
          time: "00:01.000",
          shot: 0,
          text: "first",
          at: "2026-11-14T10:00:01.000Z",
        },
      }),
    });
    assert.equal(add1.status, 200);
    assert.deepEqual(sent, ["notes"]);
    assert.equal(synced, 1);

    await app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        note: {
          id: "n2",
          t: 2,
          time: "00:02.000",
          shot: 0,
          text: "second",
          at: "2026-11-14T10:00:02.000Z",
        },
      }),
    });
    await app.request("/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        note: {
          id: "n3",
          t: 3,
          time: "00:03.000",
          shot: 0,
          text: "third",
          at: "2026-11-14T10:00:03.000Z",
        },
      }),
    });
    notes.change("n2", { remove: true });

    assert.deepEqual(notes.change("n1", { claim: true }), { ok: true });
    sent.length = 0;
    const okFix = await app.request("/notes/n1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fix: { rating: 8 } }),
    });
    assert.equal(okFix.status, 200);
    assert.deepEqual(sent, ["notes"]);

    sent.length = 0;
    const badApprove = await app.request("/api/notes/missing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approve: true }),
    });
    assert.equal(badApprove.status, 409);
    assert.deepEqual(sent, []);

    const listRes = await app.request("/api/notes");
    assert.equal(listRes.status, 200);
    const body = await listRes.json();
    assert.deepEqual(
      body.map((x) => x.id),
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
    const r = notes.change("abc1", {
      fix: {
        ask: true,
        what: "   ",
        afterData: "data:image/png;base64,iVBORw0KGgo=",
      },
    });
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
      body: JSON.stringify({
        fix: {
          ask: true,
          what: "   ",
          afterData: "data:image/png;base64,iVBORw0KGgo=",
        },
      }),
    });
    assert.equal(res.ok, false);
    assert.equal(existsSync(join(dir, "notes/img/abc1_fix0.png")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
