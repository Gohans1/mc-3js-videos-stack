import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { MC } from "../../../scripts/test/mc.ts";
import { feedbackForSave, hasFeedback, withFeedbackShortcut } from "../app/notes/feedback.ts";
import { lessonsFor } from "../src/lessons.mjs";
import { NoteIn } from "../src/note-input.mjs";

const note = (id, t, at, extra = {}) => ({
  id,
  t,
  at,
  time: `00:${String(t).padStart(2, "0")}.000`,
  shot: 1,
  text: `note at ${t}`,
  ...extra,
});
const film = (notes) => {
  const dir = mkdtempSync(join(tmpdir(), "film-"));
  mkdirSync(join(dir, "notes"));
  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    notes.map((n) => JSON.stringify(n) + "\n").join(""),
  );
  return dir;
};
const report = (dir, ...args) =>
  execFileSync(MC, ["notes", ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, MC_LESSONS: join(dir, "no-lessons") },
  });

const written = [
  note("a", 5, "2026-11-06T10:00:00Z"),
  note("b", 10, "2026-11-06T10:01:00Z"),
  note("c", 8, "2026-11-06T10:02:00Z"),
];

test("deleted notes preserve subsequent note numbers and reject querying deleted IDs", () => {
  const dir = film(written.slice(1));
  writeFileSync(join(dir, "notes/deleted.jsonl"), JSON.stringify(written[0]) + "\n");
  const out = report(dir);
  assert.deepEqual(
    out
      .split("\n")
      .filter((l) => l.startsWith("#"))
      .map((l) => l.split(" ").slice(0, 2).join(" ")),
    ["#2 b", "#3 c"],
  );
  assert.match(report(dir, "#3"), /^## #3 c /m);
  const r = spawnSync(MC, ["notes", "#1"], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /note #1 \(a\) was deleted by the creator/);
});

test("reopened rounds render in chronological order with rewordings, next actions, and rule scope moves", () => {
  const dir = film([
    {
      ...written[0],
      text: "door too fast and loud",
      fixes: [{ what: "slowed door", checkpoint: "v1", at: "2026-11-06T11:00:00Z" }],
      edits: [{ was: "door too fast", at: "2026-11-06T12:00:00Z" }],
      state: "open",
      done: false,
    },
    {
      ...written[1],
      fixes: [{ what: "sped up", checkpoint: "v1", at: "2026-11-06T11:00:00Z" }],
      asks: [{ text: "still slow", at: "2026-11-06T12:00:00Z" }],
    },
    {
      ...written[2],
      learned: { what: "doors swing in 1 s: lessons/doors.md", scope: "all", at: "t1" },
      remember: { scope: "film", at: "t2" },
    },
  ]);
  const a = report(dir, "a");
  assert.match(a, /^## #1 a .* \(BACK TO YOU: the creator reworded it after your answer\)$/m);
  assert.ok(a.includes("fixed: slowed door (v1)\ncreator reworded it at 2026-11-06T12:00:00Z, it was: door too fast\n"));
  assert.match(report(dir, "b"), /^## #2 b .* \(BACK TO YOU: the creator answered\)$/m);
  assert.match(
    report(dir, "c"),
    /changed it to this film after you kept it for every film: move the rule/,
  );
});

test("note detail formats tap, drawn path/box/arrow, edit context, pasted refs, and --cam gating", () => {
  const dir = film([
    note("n1", 4, "2026-11-06T10:00:00Z", {
      shot: 2,
      shotName: "corridor",
      done: true,
      pin: { x: 0.25, y: 0.75, what: "torch", world: [1.5, 2, -3] },
      marks: [
        {
          kind: "path",
          ts: [4, 5],
          pts: [
            [0.1, 0.2],
            [0.4, 0.6],
          ],
          hits: [{ what: "floor", world: [0, 0, 0] }, null],
        },
        {
          kind: "box",
          t: 4,
          pts: [
            [0.8, 0.7],
            [0.2, 0.3],
          ],
          hits: [{ what: "door" }],
        },
        {
          kind: "arrow",
          t: 4,
          pts: [
            [0.1, 0.1],
            [0.9, 0.9],
          ],
          hits: [{ what: "steve" }, { what: "lever" }],
        },
      ],
      cam: { line: "{ t: 4, p: [0, 2, 5] }", warn: "free cam" },
      refs: ["notes/img/n1_r0.jpg"],
      context: {
        shot: { from: 0, to: 9, into: 4 },
        voice: { word: "door.", wordAt: 4.1 },
        muted: true,
        view: { phone: true, screen: [412, 915] },
      },
      fixes: [{ what: "raised light", checkpoint: "abc1234" }],
    }),
    note("f", 5, "2026-11-06T10:01:00Z", {
      freeCam: true,
      cam: { line: "p: [1, 2, 3], l: [0, 0, 0], fov: 40" },
    }),
  ]);
  const one = report(dir, "n1", "--cam");
  assert.ok(one.includes('tap: 25% across, 75% down, on "torch", world [1.5, 2, -3]'));
  assert.ok(
    one.includes('drawn: path 4s (10%, 20%) on "floor" world [0, 0, 0] -> 5s (40%, 60%) on "?"'),
  );
  assert.ok(
    one.includes('drawn: box at 4s: 20-80% across, 30-70% down, middle (50%, 50%) on "door"'),
  );
  assert.ok(
    one.includes('drawn: arrow at 4s: tail (10%, 10%) on "steve", head (90%, 90%) on "lever"'),
  );
  assert.ok(one.includes("heard: the studio was MUTED"));
  assert.ok(one.includes("seen on a phone, screen 412x915"));
  assert.ok(one.includes("reference 1 (pasted by the creator, not the film):"));
  assert.ok(one.includes("camera: { t: 4, p: [0, 2, 5] } (free cam)"));
  assert.ok(!report(dir, "n1").includes("camera:"));
  assert.ok(report(dir, "f").includes("seen through the free camera:"));
});

test("--limit, --sort, and invalid flags validate before touching film files", () => {
  const iso = (i) => `2026-11-06T10:${String(i).padStart(2, "0")}:00Z`;
  const dir = film([
    note("a", 30, iso(0), { shot: 1 }),
    note("b", 10, iso(1), { shot: 2 }),
    note("c", 20, iso(2), {
      shot: 3,
      fixes: [{ what: "fixed", checkpoint: "a", at: iso(5) }],
      asks: [{ text: "off", at: iso(6) }],
    }),
  ]);
  const ids = (txt) => [...txt.matchAll(/^#\d+ (\w+) /gm)].map((m) => m[1]);
  assert.deepEqual(ids(report(dir, "--sort", "written")), ["a", "b", "c"]);
  assert.deepEqual(ids(report(dir, "--sort", "film")), ["b", "c", "a"]);
  assert.match(report(dir, "--limit", "1"), /Page 1\/3.*bun run notes --limit 1 --page 2/s);

  for (const args of [
    ["--sort", "priority"],
    ["--limit", "-1"],
    ["--limit", "0"],
    ["--page", "0"],
    ["--type", "bad"],
    ["--rating", "11"],
    ["--within", "1"],
    ["--from", "4", "--to", "3"],
    ["a", "--shot", "1"],
    ["-1"],
  ]) {
    const r = spawnSync(MC, ["notes", ...args], { cwd: tmpdir(), encoding: "utf8" });
    assert.equal(r.status, 2, args.join(" "));
  }
});

test("notes the creator gave back come first, each group as written, with the time of every answer", () => {
  const at = (m) => `2026-11-06T10:0${m}:00.000Z`;
  const choices = [
    { name: "Dusk", picture: "p" },
    { name: "Noon", picture: "p" },
  ];
  const dir = film([
    note("a", 3, at(0)),
    note("b", 5, at(1), {
      rounds: [{ at: at(5), options: choices, picked: [2], answeredAt: at(8) }],
      asks: [{ text: "Picked 2 (Noon).", at: at(8) }],
    }),
    note("c", 1, at(2)),
    note("d", 2, at(3), {
      fixes: [{ what: "which red?", ask: true, at: at(4) }],
      asks: [{ text: "the dark one", at: at(6) }],
    }),
  ]);
  const ids = (...args) => JSON.parse(report(dir, ...args, "--json")).notes.map((n) => n.id);
  assert.deepEqual(ids(), ["b", "d", "a", "c"]);
  assert.deepEqual(ids("--sort", "written"), ["a", "b", "c", "d"]);
  const out = report(dir);
  assert.ok(out.includes("creator answered at 2026-11-06T10:08:00Z: Picked 2 (Noon)."), out);
  assert.ok(report(dir, "d").includes("creator answered at 2026-11-06T10:06:00Z: the dark one"));
  assert.match(out, /latest words win/);
  assert.ok(!report(film([note("a", 3, at(0))])).includes("latest words win"));
});

test("without --state only open notes are listed, as written, and the rest are counted", () => {
  const dir = film([
    note("a", 3, "2026-11-06T10:00:00Z"),
    note("b", 5, "2026-11-06T10:01:00Z"),
    note("c", 1, "2026-11-06T10:02:00Z"),
    note("d", 2, "2026-11-06T10:03:00Z", { state: "fixing", claimedAt: "2026-11-06T10:09:00Z" }),
    note("e", 4, "2026-11-06T10:04:00Z", { state: "check", fixes: [{ what: "which?", ask: true }] }),
    note("f", 6, "2026-11-06T10:05:00Z", { state: "done" }),
    note("g", 7, "2026-11-06T10:06:00Z", { purpose: "always" }),
    note("h", 8, "2026-11-06T10:07:00Z", {
      state: "done",
      remember: { scope: "film", at: "2026-11-06T10:08:00Z" },
    }),
  ]);
  const ids = (...args) => JSON.parse(report(dir, ...args, "--json")).notes.map((n) => n.id);
  assert.deepEqual(ids(), ["a", "b", "c"]);
  assert.deepEqual(ids("--state", "all"), ["a", "b", "c", "d", "e", "f", "g", "h"]);
  assert.deepEqual(ids("--purpose", "always"), ["g"]);
  assert.deepEqual(ids("f"), ["f"]);
  const counts =
    "Not listed: 1 being fixed (--state fixing), 1 waiting for the creator (--state check), 2 done (--state done), 1 that must always hold (--purpose always, --purpose rule). Everything: --state all";
  const out = report(dir);
  assert.ok(out.includes(counts), out);
  assert.match(out, /asked you to remember these[^]*#8/);
  assert.equal(JSON.parse(report(dir, "--json")).notListed, counts);
  assert.ok(!report(dir, "--state", "all").includes("Not listed"));
  assert.match(report(dir, "--near", "6", "--within", "0.1"), /^0 open notes[^]*Not listed: 1 done/);
});

test("fixing work timers, --near boundaries, feedback filters, review history, and NoteIn intake work end-to-end", () => {
  const claimedAt = new Date(Date.now() - 65_000).toISOString();
  const dir = film([
    note("a", 0.3, "2026-11-01", { state: "fixing", claimedAt }),
    note("b", 0.5, "2026-11-02", {
      state: "done",
      types: ["transition"],
      rating: 8,
      refDirection: "more",
      keyAction: true,
      fixes: [
        {
          what: "first",
          rating: 5,
          work: { startedAt: "2026-11-06T10:00:00Z", elapsedMs: 93_000 },
          review: { rating: 9, text: "Smooth", at: "2026-11-05" },
          at: "2026-11-04",
        },
      ],
    }),
    note("c", 0.299, "2026-11-03", { type: "sfx", state: "check", fixes: [{ what: "which door?", ask: true }] }),
  ]);
  const fixing = report(dir, "--state", "fixing");
  assert.match(fixing, /^#1 a .*\[fixing · \d+:\d\d\]/m);
  assert.match(report(dir, "a"), /^work in progress: \d+:\d\d/m);
  assert.match(report(dir, "b"), /^work: 1:33/m);
  assert.deepEqual(
    JSON.parse(report(dir, "--near", "0.4", "--within", "0.1", "--state", "all", "--json")).notes.map((n) => n.id),
    ["a", "b"],
  );
  const rev = report(dir, "--type", "transition", "--rating", "8", "--review-rating", "9", "--state", "all");
  assert.match(rev, /^#2 b .*\[Transition, 8\/10, .*Last review 9\/10, .*done\]/m);
  assert.equal(
    JSON.parse(report(dir, "--type", "sfx", "--state", "check", "--json")).notes[0].id,
    "c",
  );

  assert.equal(hasFeedback({}), false);
  assert.deepEqual(feedbackForSave({ rating: 10 }, "reference"), {
    rating: 10,
    purpose: "reference",
  });
  assert.equal(hasFeedback(withFeedbackShortcut({}, { kind: "rating", rating: 10 })), true);
  assert.equal(NoteIn.safeParse({ note: { id: "x", t: 3, text: "   " } }).success, false);
  assert.equal(
    NoteIn.parse({
      note: { id: "x", t: 3, text: " ", purpose: "reference", refTemplate: "match-transition" },
    }).note.text,
    "Reference focus · Match the transition",
  );
});

test("notes CLI surfaces project, global, and nested subfolder lessons with activity reporting", async () => {
  const execFileAsync = promisify(execFile);
  const root = mkdtempSync(join(tmpdir(), "dual-lessons-report-"));
  const globalDir = join(root, "global-lessons");
  const filmDir = join(root, "films/cell-break");
  const projectDir = join(filmDir, "lessons");
  mkdirSync(join(globalDir, "sound/foley"), { recursive: true });
  mkdirSync(join(projectDir, "craft/camera"), { recursive: true });
  mkdirSync(join(filmDir, "notes"), { recursive: true });
  mkdirSync(join(filmDir, "renders/live"), { recursive: true });

  writeFileSync(
    join(globalDir, "sound/foley/steps.md"),
    "---\nwhen: steps\n---\n# Steps\n\n## Match block\n",
  );
  writeFileSync(
    join(projectDir, "craft/camera/handheld.md"),
    "---\nwhen: cam\n---\n# Handheld\n\n## Soft micro pan\n",
  );
  const n = note("a", 4, "2026-11-06T10:00:00Z", {
    remember: { scope: "film", at: "2026-11-06T10:00:01Z" },
  });
  writeFileSync(join(filmDir, "notes/notes.jsonl"), `${JSON.stringify(n)}\n`);

  await lessonsFor([{ id: "a", text: n.text }], {
    dir: globalDir,
    projectDir,
    cache: join(filmDir, "notes/lessons-cache.json"),
    judge: async (_, pool) => pool.map((x) => [0.95, x, 1.0]),
  });

  const told = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/api/activity") told.push(JSON.parse(body));
      res.end("ok");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    writeFileSync(
      join(filmDir, "renders/live/studio.json"),
      JSON.stringify({ port: server.address().port }),
    );
    const { stdout: out } = await execFileAsync(MC, ["notes", "a"], {
      cwd: filmDir,
      encoding: "utf8",
      env: { ...process.env, MC_LESSONS: globalDir },
    });
    assert.ok(out.includes("lesson (this film): lessons/craft/camera/handheld.md"), out);
    assert.ok(out.includes("lesson (every film): ../../global-lessons/sound/foley/steps.md"), out);
    assert.ok(out.includes("nested subfolders ok"), out);
    const lessonTell = told.find((e) => Array.isArray(e.lessons));
    assert.deepEqual(lessonTell?.lessons, [
      "film:craft/camera/handheld.md",
      "all:sound/foley/steps.md",
    ]);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
