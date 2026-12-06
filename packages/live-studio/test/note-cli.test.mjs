import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { markDone, resolveNote, sendChange } from "../src/note-cli.mjs";
import { createNotes } from "../src/notes.mjs";

const note = (id, text, extra = {}) => ({ id, t: 10, time: "0:10.000", shot: 2, text, ...extra });
const fixing = { state: "fixing", claimedAt: new Date().toISOString() };
const film = (notes) => {
  const dir = mkdtempSync(join(tmpdir(), "film-"));
  mkdirSync(join(dir, "notes"));
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    notes.map((n) => JSON.stringify(n) + "\n").join(""),
  );
  return dir;
};
const readNotes = (dir) =>
  readFileSync(join(dir, "notes/notes.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const writePng = (dir, name = "after.png") => {
  writeFileSync(join(dir, name), PNG_1X1);
  return name;
};

test("claim and release control the note's work timer and done records the elapsed attempt", () => {
  const dir = film([note("a", "tighten the cut"), note("ref", "match", { purpose: "reference" })]);
  const submit = () => answer(dir, "done", "a", "--rating", "5", "--no-after", "Timing-only fix");

  const unclaimed = submit();
  assert.equal(unclaimed.status, 2);
  assert.match(unclaimed.stderr, /note claim/);
  const claim = answer(dir, "claim", "#1");
  assert.equal(claim.status, 0, claim.stderr);
  assert.match(claim.stdout, /^#1 a: fixing/m);
  const [started] = readNotes(dir);
  assert.equal(started.state, "fixing");
  assert.ok(Number.isFinite(Date.parse(started.claimedAt)));
  assert.equal(answer(dir, "claim", "a").status, 2);
  assert.equal(readNotes(dir)[0].claimedAt, started.claimedAt);
  assert.equal(answer(dir, "claim", "ref").status, 2);

  const release = answer(dir, "release", "a");
  assert.equal(release.status, 0, release.stderr);
  assert.equal(readNotes(dir)[0].state, "open");
  assert.equal(readNotes(dir)[0].claimedAt, undefined);
  assert.equal(answer(dir, "claim", "a").status, 0);
  const [restarted] = readNotes(dir);
  const done = submit();
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /work \d+:\d\d/);
  const [submitted] = readNotes(dir);
  assert.equal(submitted.state, "check");
  assert.equal(submitted.claimedAt, undefined);
  const [fix] = submitted.fixes;
  assert.deepEqual(fix.work, {
    startedAt: restarted.claimedAt,
    elapsedMs: Date.parse(fix.at) - Date.parse(restarted.claimedAt),
  });
});

test("done with no studio running writes the fix into the notes itself, waiting for the creator's check", async () => {
  const dir = film([note("a", "x", fixing), note("b", "y")]);
  const pic = writePng(dir);
  await markDone(dir, "a", "moved the chair", { rating: 8, after: pic });
  const [a, b] = readNotes(dir);
  assert.equal(a.state, "check");
  assert.equal(a.fixes[0].what, "moved the chair");
  assert.equal(a.fixes[0].after, "notes/img/a_fix0.png");
  assert.deepEqual(readFileSync(join(dir, a.fixes[0].after)), PNG_1X1);
  assert.ok(!b.done);
});

test("a question goes on the note as one from the AI, and learned is refused until the creator asks to remember", async () => {
  const dir = film([note("a", "x"), note("b", "y", { remember: { scope: "film", at: "t" } })]);
  await sendChange(dir, "a", { fix: { what: "iron door or wooden?", ask: true } });
  assert.equal(readNotes(dir)[0].fixes[0].ask, true);
  await assert.rejects(sendChange(dir, "a", { learned: { what: "x" } }), /never asked to remember/);
  await sendChange(dir, "b", { learned: { what: "slams on the shut frame: src/scene.ts" } });
  assert.equal(readNotes(dir)[1].learned.scope, "film");
});

test("what the studio refuses comes back as its reason", async () => {
  const dir = film([note("a", "x")]);
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.statusCode = 409;
      res.end("nothing to approve: the AI has not answered this note");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  writeFileSync(
    join(dir, "renders/live/studio.json"),
    JSON.stringify({ port: server.address().port }),
  );
  try {
    await assert.rejects(sendChange(dir, "a", { approve: true }), /nothing to approve/);
  } finally {
    server.close();
  }
});

test("a note named by the number bun run notes shows is the one written that many-th, done ones counted", () => {
  const dir = film([
    note("late", "x", { at: "2026-11-02" }),
    note("first", "y", { at: "2026-11-01", done: true }),
  ]);
  assert.equal(resolveNote(dir, "2"), "late");
  assert.equal(resolveNote(dir, "#1"), "first");
  assert.equal(resolveNote(dir, "late"), "late");
  assert.throws(
    () => resolveNote(dir, "3"),
    /no such note: 3 \(the ids and #numbers: bun run notes/,
  );
});

test("a note the creator deleted keeps its number, so the numbers read before it never move to another note", () => {
  const dir = film([note("b", "y", { at: "2026-11-02" }), note("c", "z", { at: "2026-11-03" })]);
  writeFileSync(
    join(dir, "notes/deleted.jsonl"),
    JSON.stringify(note("a", "x", { at: "2026-11-01" })) + "\n",
  );
  assert.equal(resolveNote(dir, "2"), "b");
  assert.equal(resolveNote(dir, "#3"), "c");
  assert.throws(() => resolveNote(dir, "1"), /note #1 \(a\) was deleted by the creator/);
  assert.throws(() => resolveNote(dir, "a"), /note #1 \(a\) was deleted by the creator/);
});

test("a line with an id but not a whole note is no note to answer", () => {
  const dir = film([note("a", "x"), { id: "bad", t: 3 }]);
  assert.throws(() => resolveNote(dir, "bad"), /no such note: bad/);
});

test("a studio too busy to answer in time is no stopped one: nothing goes into the file behind its back", async () => {
  const dir = film([note("a", "x", fixing)]);
  const server = createServer(() => {});
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  writeFileSync(
    join(dir, "renders/live/studio.json"),
    JSON.stringify({ port: server.address().port }),
  );
  try {
    await assert.rejects(
      markDone(dir, "a", "fixed", { rating: 8, noAfterReason: "Non-visual tweak" }),
      /studio did not answer in 3 s/,
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.deepEqual(readNotes(dir)[0], note("a", "x", fixing));
});

test("done goes through the running studio, and leaves the file to it", async () => {
  const dir = film([note("a", "x", fixing)]);
  const got = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
    });
    req.on("end", () => {
      got.push({ url: req.url, body: JSON.parse(body) });
      res.end("ok");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  writeFileSync(
    join(dir, "renders/live/studio.json"),
    JSON.stringify({ port: server.address().port }),
  );
  try {
    await markDone(dir, "a", "moved the chair", {
      rating: 8,
      noAfterReason: "Verified framing numerically",
    });
  } finally {
    server.close();
  }
  assert.equal(got.length, 1);
  assert.equal(got[0].url, "/api/notes/a");
  assert.equal(got[0].body.fix.what, "moved the chair");
  assert.equal(got[0].body.fix.claimedAt, fixing.claimedAt);
  assert.ok(!readNotes(dir)[0].done);
});

test("a studio that has stopped since is passed over for the file", async () => {
  const dir = film([note("a", "x", fixing)]);
  writeFileSync(join(dir, "renders/live/studio.json"), JSON.stringify({ port: 1 }));
  await markDone(dir, "a", "fixed", { rating: 8, noAfterReason: "Verified headless timing" });
  assert.equal(readNotes(dir)[0].state, "check");
});

const NOTES = join(import.meta.dirname, "../notes.mjs");
const list = (dir, ...args) => spawnSync("bun", [NOTES, ...args], { cwd: dir, encoding: "utf8" });

test("JSON exposes filtered notes in order with stable numbers and recorded coordinates", () => {
  const dir = film([
    note("a", "first", { t: 4, time: "0:04.000", shot: 1, scene: 3 }),
    note("b", "checked", { shot: 1, state: "check", done: true }),
    note("c", "latest", { t: 6, time: "0:06.000", shot: 1, refs: ["notes/img/c.png"] }),
    note("d", "other shot", { shot: 2 }),
  ]);
  writeFileSync(join(dir, "notes/lessons-config.json"), "{");
  const selected = list(
    dir,
    "--json",
    "--shot",
    "1",
    "--state",
    "open",
    "--sort",
    "newest",
    "--limit",
    "1",
  );
  assert.equal(selected.status, 0, selected.stderr);
  const { notes, total } = JSON.parse(selected.stdout);
  assert.equal(total, 2);
  assert.deepEqual(
    notes.map(({ id, number, state, recordedTime, refs }) => ({
      id,
      number,
      state,
      recordedTime,
      refs,
    })),
    [{ id: "c", number: 3, state: "open", recordedTime: 6, refs: ["notes/img/c.png"] }],
  );

  const exact = list(dir, "#2", "--json");
  assert.equal(exact.status, 0, exact.stderr);
  assert.equal(JSON.parse(exact.stdout).notes[0].state, "check");
  const empty = list(dir, "--json", "--shot", "99");
  assert.deepEqual(JSON.parse(empty.stdout), {
    notes: [],
    total: 0,
    page: 1,
    limit: 15,
    pages: 1,
    nextPage: null,
    previousPage: null,
  });
  const unknown = list(dir, "#99", "--json");
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, "");
});

const NOTE = join(import.meta.dirname, "../note.mjs");
const answer = (dir, ...args) => {
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "");
  return spawnSync("bun", [NOTE, ...args], { cwd: dir, encoding: "utf8" });
};

test("deleted notes can be listed and restored by ID without losing evidence or other archive lines", () => {
  const dir = film([note("b", "active", { at: "2026-11-02" })]);
  const archived = note("a", "old shot", {
    at: "2026-11-01",
    state: "done",
    img: "notes/img/a.jpg",
    fixes: [{ what: "Fixed", at: "2026-11-01" }],
  });
  const archive = join(dir, "notes/deleted.jsonl");
  const invalidUtf8 = Buffer.from(
    JSON.stringify(note("c", "corrupt\xff", { at: "2026-11-03" })) + "\n",
    "latin1",
  );
  const badShape = [
    note("d", null, { at: "2026-10-31" }),
    note("e", "bad fix", { at: "2026-11-04", fixes: [null] }),
  ];
  const badLines = Buffer.concat([
    Buffer.from("42\n"),
    invalidUtf8,
    Buffer.from(badShape.map((entry) => JSON.stringify(entry) + "\n").join("")),
  ]);
  const originalArchive = Buffer.concat([Buffer.from(JSON.stringify(archived) + "\n"), badLines]);
  writeFileSync(archive, originalArchive);
  const human = list(dir, "--deleted");
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /a .*old shot/);
  for (const id of ["c", "d", "e"]) assert.equal(answer(dir, "restore", id).status, 2);
  assert.deepEqual(readFileSync(archive), originalArchive);
  const listed = list(dir, "--deleted", "--json");
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(
    JSON.parse(listed.stdout).notes.map(({ id, number, state }) => ({ id, number, state })),
    [{ id: "a", number: 2, state: "done" }],
  );
  const restored = answer(dir, "restore", "a");
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(readNotes(dir)[1], archived);
  assert.deepEqual(readFileSync(archive), badLines);
  assert.equal(resolveNote(dir, "#2"), "a");
  assert.equal(resolveNote(dir, "#3"), "b");
  assert.equal(answer(dir, "restore", "a").status, 0);
  assert.equal(answer(dir, "restore", "#2").status, 2);
  assert.equal(readNotes(dir).length, 2);
  assert.equal(answer(dir, "restore", "missing").status, 2);
});

test("a deleted note with a numeric ID is selected by that ID before an ordinal", () => {
  for (const size of [2, 4, 7]) {
    for (const reversed of [false, true]) {
      const dir = film([]);
      try {
        const id = String(size);
        const archived = Array.from({ length: size }, (_, index) =>
          note(index === 0 ? id : `note${index}`, `Archived note ${index}`, {
            at: new Date(1730000000000 + index * 1000).toISOString(),
          }),
        );
        const stored = reversed ? archived.toReversed() : archived;
        writeFileSync(
          join(dir, "notes/deleted.jsonl"),
          stored.map((n) => JSON.stringify(n) + "\n").join(""),
        );
        const selected = list(dir, "--deleted", "--json", id, `#${id}`);
        assert.equal(selected.status, 0, selected.stderr);
        assert.deepEqual(
          JSON.parse(selected.stdout).notes.map((entry) => entry.id),
          [id, archived.at(-1).id],
        );
        const restored = answer(dir, "restore", id);
        assert.equal(restored.status, 0, restored.stderr);
        assert.deepEqual(readNotes(dir), [archived[0]]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});

test("a note with no saved shot or timecode can still be listed, undone and recovered by ID", () => {
  const dir = film([]);
  const notes = createNotes(dir);
  notes.add({ note: { id: "legacy", t: 3, text: "from the earlier API" } }, {});
  const [saved] = readNotes(dir);
  assert.equal(notes.change("legacy", { remove: true }).ok, true);
  assert.equal(notes.change("legacy", { restore: true }).ok, true);
  assert.deepEqual(readNotes(dir), [saved]);
  assert.equal(notes.change("legacy", { remove: true }).ok, true);
  const listed = list(dir, "--deleted", "--json");
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(
    JSON.parse(listed.stdout).notes.map(({ id, number }) => ({ id, number })),
    [{ id: "legacy", number: null }],
  );
  const restored = answer(dir, "restore", "legacy");
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(readNotes(dir), [saved]);
});

test("deleting after restore separates a new note from an unterminated archive line", () => {
  const a = note("a", "recover first");
  const b = note("b", "delete next");
  const dir = film([b]);
  const archive = join(dir, "notes/deleted.jsonl");
  const tail = '{"tail":';
  writeFileSync(archive, JSON.stringify(a) + "\n" + tail);
  const notes = createNotes(dir);
  assert.equal(notes.change("a", { restore: true }).ok, true);
  assert.equal(readFileSync(archive, "utf8"), tail);
  assert.equal(notes.change("b", { remove: true }).ok, true);
  assert.equal(notes.change("b", { restore: true }).ok, true);
  assert.deepEqual(readNotes(dir), [a, b]);
  assert.equal(readFileSync(archive, "utf8"), tail + "\n");
});

test("a restore retry removes the stale archive entry without overwriting a newer active note", () => {
  const latest = note("a", "edited after restoring");
  const dir = film([latest]);
  const archive = join(dir, "notes/deleted.jsonl");
  const other = JSON.stringify(note("b", "still deleted")) + "\n";
  writeFileSync(archive, JSON.stringify(note("a", "old text")) + "\n" + other);
  const restored = answer(dir, "restore", "a");
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(readNotes(dir), [latest]);
  assert.equal(readFileSync(archive, "utf8"), other);
});

test("a restore sends the existing Studio operation when the server owns the note files", async () => {
  const dir = film([note("b", "active", { at: "2026-11-02" })]);
  const archive = join(dir, "notes/deleted.jsonl");
  const archived = JSON.stringify(note("a", "deleted", { at: "2026-11-01" })) + "\n";
  writeFileSync(archive, archived);
  const got = [];
  const server = createServer(async (req, res) => {
    const body = await new Response(req).json();
    got.push({ url: req.url, body });
    res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  writeFileSync(
    join(dir, "renders/live/studio.json"),
    JSON.stringify({ port: server.address().port }),
  );
  try {
    assert.equal(await sendChange(dir, "a", { restore: true }), "studio");
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.deepEqual(got, [{ url: "/api/notes/a", body: { restore: true } }]);
  assert.deepEqual(
    readNotes(dir).map((row) => row.id),
    ["b"],
  );
  assert.equal(readFileSync(archive, "utf8"), archived);
});

test("an answer names the SFX note it went on by number, type and words", () => {
  const dir = film([
    note("a", "the door slam is too loud", { ...fixing, at: "2026-11-01", type: "sfx" }),
  ]);
  const pic = writePng(dir);
  const r = answer(dir, "done", "1", "quieted the door", "--rating", "8", "--after", pic);
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout,
    /^#1 a \[SFX\] "the door slam is too loud": self-score 8\/10, waits for the creator's check/m,
  );
});

test("note done accepts a self-score and proof without a written description", () => {
  const dir = film([note("a", "the cut is too early", { ...fixing, rating: 4 })]);
  const pic = writePng(dir);
  const request = (...args) => answer(dir, "done", "a", ...args);

  assert.match(request("--rating", "8.5", "--after", pic).stderr, /whole number.*0.*10/);
  assert.equal(readNotes(dir)[0].fixes, undefined);

  const result = request("--rating", "0", "--after", pic);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /self-score 0\/10/);
  const [saved] = readNotes(dir);
  assert.equal(saved.rating, 4);
  assert.equal(saved.state, "check");
  assert.equal(saved.fixes[0].rating, 0);
  assert.equal(saved.fixes[0].what, "");
  assert.match(saved.fixes[0].after, /notes\/img\/a_fix0\.png$/);
  assert.match(list(dir, "a").stdout, /AI self-score 0\/10/);
});

test("note done refuses a repair with no self-score and keeps its claim and proof unchanged", () => {
  const dir = film([note("a", "the cut is too early", fixing)]);
  const [before] = readNotes(dir);
  const pic = writePng(dir);

  const result = answer(dir, "done", "a", "Cut one frame later", "--after", pic);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /--rating/);
  assert.deepEqual(readNotes(dir)[0], before);
  assert.equal(existsSync(join(dir, "notes/img/a_fix0.png")), false);
});

test("note done refuses a reference cue without changing it", () => {
  const dir = film([note("ref1", "match the motion", { purpose: "reference" })]);
  const result = answer(dir, "done", "ref1", "--rating", "9", "--after", writePng(dir));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /reference cue/);
  assert.equal(readNotes(dir)[0].fixes, undefined);
});

test("done enforces --after <image> or --no-after <reason>, stores custom cam/t, and rejects missing or conflicting proof", async () => {
  const dir = film([
    note("a", "moved bench", { ...fixing, at: "2026-11-01" }),
    note("b", "louder step", { ...fixing, at: "2026-11-02" }),
  ]);
  const pic = writePng(dir, "moved.png");

  const missing = answer(dir, "done", "1", "--rating", "8");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--after.*--no-after/);
  assert.match(missing.stderr, /--inspect .*--cam/);

  const both = answer(
    dir,
    "done",
    "1",
    "--rating",
    "8",
    "--after",
    pic,
    "--no-after",
    "not needed",
  );
  assert.equal(both.status, 2);
  assert.match(both.stderr, /not both/);

  const badFile = answer(dir, "done", "1", "--rating", "8", "--after", "missing.png");
  assert.equal(badFile.status, 2);
  assert.match(badFile.stderr, /not found/);
  writeFileSync(join(dir, "not-img.txt"), "hello");
  const badMime = answer(dir, "done", "1", "--rating", "8", "--after", "not-img.txt");
  assert.equal(badMime.status, 2);
  assert.match(badMime.stderr, /PNG, JPEG, or WebP/);
  const blankReason = answer(dir, "done", "2", "--rating", "8", "--no-after", "   ");
  assert.equal(blankReason.status, 2);

  assert.equal(
    answer(dir, "done", "1", "--rating", "8", "--after", pic, "--cam", "1,2,3,4,5,6,50,").status,
    2,
  );
  assert.equal(answer(dir, "ask", "1", "hold longer?", "--no-after", "unused").status, 2);

  const okAfter = answer(
    dir,
    "done",
    "1",
    "--rating",
    "8",
    "--after",
    pic,
    "--cam",
    "2.5,3,8,0.5,1,0,45",
    "--t",
    "0:12.500",
  );
  assert.equal(okAfter.status, 0, okAfter.stderr);
  const [savedA] = readNotes(dir);
  assert.equal(savedA.fixes[0].after, "notes/img/a_fix0.png");
  assert.equal(savedA.fixes[0].t, 12.5);
  assert.deepEqual(savedA.fixes[0].cam, { p: [2.5, 3, 8], l: [0.5, 1, 0], fov: 45 });
  const detailA = list(dir, "a", "--done");
  assert.equal(detailA.status, 0, detailA.stderr);
  assert.match(detailA.stdout, /after picture: .*a_fix0\.png/);
  assert.match(detailA.stdout, /after view: at 12\.5s p=\[2\.5, 3, 8\] l=\[0\.5, 1, 0\] fov=45/);

  const okReason = answer(
    dir,
    "done",
    "2",
    "--rating",
    "8",
    "--no-after",
    "Audio-only gain change",
  );
  assert.equal(okReason.status, 0, okReason.stderr);
  const [, savedB] = readNotes(dir);
  assert.equal(savedB.fixes[0].noAfterReason, "Audio-only gain change");
  assert.equal(savedB.fixes[0].after, undefined);
  const detailB = list(dir, "b", "--done");
  assert.match(detailB.stdout, /no after picture reason: Audio-only gain change/);
});

test("done refuses to replace a fix that is waiting for review", () => {
  const dir = film([
    note("a", "x", {
      at: "2026-11-01",
      state: "check",
      done: true,
      fixes: [{ what: "y", at: "t" }],
    }),
  ]);
  const r = answer(dir, "done", "a", "--rating", "8", "--no-after", "Verified hinge timing");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /waits for the creator's check/);
  assert.equal(readNotes(dir)[0].fixes.length, 1);
});

test("done on a note that isn't there says so", async () => {
  const dir = film([note("a", "x")]);
  await assert.rejects(
    markDone(dir, "zz", "fixed", { rating: 8, noAfterReason: "Non-existent note test" }),
    /no such note: zz/,
  );
});

test("done and ask stay focused on the selected note when other notes arrived", () => {
  const dir = film([
    note("a", "fix hero glow", fixing),
    note("b", "tune pan speed"),
    note("added", "new unrelated feedback"),
  ]);
  const oldReads = JSON.stringify({ lastList: { at: 1, knownIds: ["a", "b"] } });
  writeFileSync(join(dir, "notes/note-reads.json"), oldReads);

  const done = answer(dir, "done", "a", "--rating", "8", "--no-after", "Verified in motion");
  const ask = answer(dir, "ask", "b", "should the pan hold longer?");
  assert.equal(done.status, 0, done.stderr);
  assert.equal(ask.status, 0, ask.stderr);
  assert.match(done.stdout, /waits for the creator's check/);
  assert.match(ask.stdout, /waits for the creator's answer/);
  assert.doesNotMatch(
    done.stdout + ask.stdout,
    /new notes? added while|new unrelated feedback|next: bun run notes/,
  );
  assert.equal(readFileSync(join(dir, "notes/note-reads.json"), "utf8"), oldReads);
});

test("done --cam accepts 135mm prime fov (8.6) and +/-pi roll while rejecting out-of-range fov/roll", () => {
  const dir = film([note("a", "x", fixing)]);
  const pic = writePng(dir);

  const submit = (cam) => answer(dir, "done", "1", "--rating", "8", "--after", pic, "--cam", cam);
  const narrow = submit("1,2,3,4,5,6,0.05,0");
  const wide = submit("1,2,3,4,5,6,180,0");
  const rolled = submit("1,2,3,4,5,6,50,3.2");
  for (const failure of [narrow, wide, rolled]) assert.equal(failure.status, 2);
  assert.match(narrow.stderr, /--cam fov/);
  assert.match(wide.stderr, /--cam fov/);
  assert.match(rolled.stderr, /--cam roll/);

  const prime = submit("1,2,3,4,5,6,8.6,1.5");
  assert.equal(prime.status, 0, prime.stderr);
  const [saved] = readNotes(dir);
  assert.deepEqual(saved.fixes[0].cam, { p: [1, 2, 3], l: [4, 5, 6], fov: 8.6, roll: 1.5 });
});

test("notes CLI selects comma lists, numeric ranges, and unambiguous 4+ char ID prefixes while rejecting ambiguous prefixes", () => {
  const dir = film([
    note("alpha1111", "one", { at: "2026-11-01" }),
    note("alpha2222", "two", { at: "2026-11-02" }),
    note("beta33333", "three", { at: "2026-11-03" }),
    note("gamma4444", "four", { at: "2026-11-04" }),
  ]);
  const combo = list(dir, "1,3-4", "--json");
  assert.equal(combo.status, 0, combo.stderr);
  assert.deepEqual(
    JSON.parse(combo.stdout).notes.map((n) => n.id),
    ["alpha1111", "beta33333", "gamma4444"],
  );

  const uniqPrefix = list(dir, "beta3", "--json");
  assert.equal(uniqPrefix.status, 0, uniqPrefix.stderr);
  assert.deepEqual(
    JSON.parse(uniqPrefix.stdout).notes.map((n) => n.id),
    ["beta33333"],
  );

  const ambig = list(dir, "alpha", "--json");
  assert.equal(ambig.status, 2);
  assert.match(ambig.stderr, /ambiguous note prefix/);

  const gapDir = film([
    note("g1", "first", { at: "2026-11-01" }),
    note("g3", "third", { at: "2026-11-03" }),
  ]);
  writeFileSync(
    join(gapDir, "notes/deleted.jsonl"),
    JSON.stringify(note("g2", "deleted", { at: "2026-11-02" })) + "\n",
  );
  const gapRange = list(gapDir, "1-3", "--json");
  assert.equal(gapRange.status, 0, gapRange.stderr);
  assert.deepEqual(
    JSON.parse(gapRange.stdout).notes.map((n) => n.id),
    ["g1", "g3"],
  );
});
