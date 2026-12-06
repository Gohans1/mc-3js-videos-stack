import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { feedbackForSave, hasFeedback, withFeedbackShortcut } from "../app/notes/feedback.ts";
import { NoteIn } from "../src/note-input.mjs";

const REPORT = join(dirname(fileURLToPath(import.meta.url)), "../notes.mjs");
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
  execFileSync("bun", [REPORT, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, MC_LESSONS: join(dir, "no-lessons") },
  });
const written = [
  note("a", 5, "2026-11-06T10:00:00Z"),
  note("b", 10, "2026-11-06T10:01:00Z"),
  note("c", 8, "2026-11-06T10:02:00Z"),
];

test("the index lists notes in the order they were written, numbered", () => {
  const lines = report(film(written))
    .split("\n")
    .filter((l) => l.startsWith("#"));
  assert.deepEqual(
    lines.map((l) => l.split(" ").slice(0, 2).join(" ")),
    ["#1 a", "#2 b", "#3 c"],
  );
});

test("a note keeps its number once the notes before it are done", () => {
  const dir = film([{ ...written[0], done: true }, written[1], written[2]]);
  const lines = report(dir, "--state", "open")
    .split("\n")
    .filter((l) => l.startsWith("#"));
  assert.deepEqual(
    lines.map((l) => l.split(" ")[0]),
    ["#2", "#3"],
  );
});

test("fixing notes show ongoing elapsed time and completed fixes keep their work time", () => {
  const claimedAt = new Date(Date.now() - 65_000).toISOString();
  const work = { startedAt: "2026-11-06T10:00:00Z", elapsedMs: 93_000 };
  const dir = film([
    { ...written[0], state: "fixing", claimedAt },
    {
      ...written[1],
      state: "check",
      fixes: [{ what: "", rating: 5, at: "2026-11-06T10:01:33Z", work }],
    },
    written[2],
  ]);
  const fixing = report(dir, "--state", "fixing");
  assert.match(fixing, /^#1 a .*\[fixing · \d+:\d\d\]/m);
  assert.doesNotMatch(fixing, /^#[23] /m);
  const [{ elapsedMs, ...active }, submitted, queued] = JSON.parse(report(dir, "--json")).notes;
  assert.equal(active.claimedAt, claimedAt);
  assert.ok(elapsedMs >= 65_000);
  assert.deepEqual(submitted.fixes[0].work, work);
  assert.equal(submitted.elapsedMs, undefined);
  assert.equal(queued.elapsedMs, undefined);
  assert.match(report(dir, "a"), /^work in progress: \d+:\d\d · since /m);
  assert.match(report(dir, "b"), /^work: 1:33/m);
  assert.match(report(dir, "--state", "check"), /AI 5\/10 · work 1:33/);
});

test("a note the creator deleted keeps its number: the notes after it never move to another number", () => {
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
  assert.match(out, /^2 notes of 2 \(#N counts the 1 the creator deleted too/m);
  assert.match(report(dir, "#3"), /^## #3 c /m);
  for (const key of ["#1", "a"]) {
    const r = spawnSync("bun", [REPORT, key], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /note #1 \(a\) was deleted by the creator/);
  }
});

test("the index ends on what to do next: the first open note, else a rule to keep, else waiting for the creator", () => {
  const last = (out) => out.trim().split("\n").at(-1);
  assert.match(last(report(film(written))), /^next: bun run notes a /);
  const kept = { state: "check", done: true, fixes: [{ what: "x", at: "t" }] };
  assert.match(
    last(report(film([{ ...written[0], ...kept, remember: { scope: "film", at: "t" } }]))),
    /^next: .*bun run note learned a "the rule, where"/,
  );
  assert.match(
    last(report(film([{ ...written[0], ...kept }]))),
    /^next: no notes to fix on this page/,
  );
});

test("a note's line counts what the AI tried apart from what it asked", () => {
  const out = report(
    film([
      {
        ...written[0],
        fixes: [
          { what: "door or wall?", ask: true, at: "t1" },
          { what: "slowed the door", at: "t3" },
        ],
        asks: [{ text: "the door", at: "t2" }],
        state: "check",
        done: true,
      },
    ]),
    "--done",
  );
  assert.match(out, /\[tried 1x, asked 1x, creator answered 1x,/);
});

test("a reopened note says why it is back, and its rounds read in the order they happened, rewordings among them", () => {
  const dir = film([
    {
      ...written[0],
      text: "the door is too fast and too loud",
      fixes: [{ what: "slowed the door", checkpoint: "v1", at: "2026-11-06T11:00:00Z" }],
      edits: [{ was: "the door is too fast", at: "2026-11-06T12:00:00Z" }],
      state: "open",
      done: false,
    },
    {
      ...written[1],
      fixes: [{ what: "sped up", checkpoint: "v1", at: "2026-11-06T11:00:00Z" }],
      asks: [{ text: "still slow", at: "2026-11-06T12:00:00Z" }],
    },
  ]);
  const a = report(dir, "a");
  assert.match(a, /^## #1 a .* \(BACK TO YOU: the creator reworded it after your answer\)$/m);
  assert.ok(
    a.includes("tried: slowed the door (v1)\ncreator reworded it, it was: the door is too fast\n"),
    a,
  );
  assert.match(report(dir, "b"), /^## #2 b .* \(BACK TO YOU: the creator answered\)$/m);
});

test("a rule kept for every film that the creator then narrows to this film is asked to move", () => {
  const out = report(
    film([
      {
        ...written[0],
        learned: { what: "doors swing in 1 s: lessons/doors.md", scope: "all", at: "t1" },
        remember: { scope: "film", at: "t2" },
      },
    ]),
    "a",
  );
  assert.match(out, /changed it to this film after you kept it for every film: move the rule/);
});

test("the narrated word is named only when it is near the note: across a silence the nearest one is far away", () => {
  const voice = (wordAt) => ({
    context: {
      shot: { from: 0, to: 20, into: 10 },
      voice: { word: "door.", wordAt, around: "a heavy steel door.", silence: true },
    },
  });
  const dir = film([
    note("far", 10, "2026-11-06T10:00:00Z", voice(2)),
    note("near", 10, "2026-11-06T10:01:00Z", voice(9.6)),
  ]);
  assert.doesNotMatch(report(dir, "far"), /^word:/m);
  assert.match(report(dir, "near"), /^word: "door\." at 9\.6s/m);
});

test("details come in the order written too, with the number", () => {
  const heads = report(film(written), "c", "a", "b")
    .split("\n")
    .filter((l) => l.startsWith("## "));
  assert.deepEqual(
    heads.map((l) => l.split(" ").slice(1, 3).join(" ")),
    ["#1 a", "#2 b", "#3 c"],
  );
});

test("a note's next step finds where it is heard now by its id, since a Speed edit after it moves its second", () => {
  const openNext = report(film(written), "b")
    .split("\n")
    .find((l) => l.startsWith("next:"));
  assert.match(openNext, /bun run note claim b before working/);
  assert.match(openNext, /bun run at b\b/);
  const fixingNext = report(
    film([{ ...written[1], state: "fixing", claimedAt: written[1].at }]),
    "b",
  )
    .split("\n")
    .find((l) => l.startsWith("next:"));
  assert.match(fixingNext, /bun run at b\b/);
  assert.match(fixingNext, /bun run note done b /);
});

test("the index labels a note awaiting the creator and identifies notes to remember", () => {
  const dir = film([
    written[0],
    { ...written[1], state: "check", done: true, fixes: [{ what: "x", at: "t" }] },
    { ...written[2], remember: { scope: "film", at: "t" } },
  ]);
  const out = report(dir);
  assert.match(out, /^#1 a /m);
  assert.match(out, /^#2 b .*waits for the creator's check/m);
  assert.match(out, /remember these:.*bun run note learned ID/);
  assert.match(out, /^#3 \(this film\)$/m);
});

test("a note's detail spells out its tap, drawings, the edit around it, its rounds and, with --cam, its camera", () => {
  const rich = [
    note("n1", 4, "2026-11-06T10:00:00Z", {
      shot: 2,
      shotName: "corridor",
      frame: 120,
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
      range: [3.5, 6],
      cam: { line: "{ t: 4, p: [0, 2, 5] }", warn: "free cam" },
      fixes: [{ what: "raised light", checkpoint: "abc1234" }],
      strip: "notes/img/n1_strip.jpg",
      img: "notes/img/n1.jpg",
      crop: "notes/img/n1_crop.jpg",
      frames: [{ t: 4, img: "notes/img/n1_f0.jpg" }],
    }),
    note("n2", 5, "2026-11-06T10:01:00Z", {
      shot: 3,
      text: "move\n  faster",
      fixes: [{ what: "sped up 20%", checkpoint: "abc1", at: "2026-11-06T11:00:00Z" }],
      asks: [{ text: "still slow, 20% more", at: "2026-11-06T12:00:00Z" }],
      remember: { scope: "all", at: "2026-11-06T12:00:01Z" },
    }),
    note("n3", 6, "2026-11-06T10:02:00Z", {
      shot: 3,
      state: "check",
      done: true,
      fixes: [
        { what: "iron or wooden door?", ask: true, checkpoint: "abc1", at: "2026-11-06T11:00:00Z" },
      ],
    }),
  ];
  const dir = film(rich);
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        { s: 1, e: 2, text: "Earlier" },
        { s: 4.5, e: 5.5, text: "Right now" },
        { s: 7, e: 8, text: "After" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      beats: { open_door: { title: "Open door", at: 4.8, dur: 1.0, sounds: ["creak"] } },
    }),
  );
  const one = report(dir, "n1", "--cam");
  for (const line of [
    'tap: 25% across, 75% down, on "torch", world [1.5, 2, -3]',
    'drawn: path 4s (10%, 20%) on "floor" world [0, 0, 0] -> 5s (40%, 60%) on "?"',
    'drawn: box at 4s: 20-80% across, 30-70% down, middle (50%, 50%) on "door"',
    'drawn: arrow at 4s: tail (10%, 10%) on "steve", head (90%, 90%) on "lever"',
    "next (today's edit): Right now",
    `action (today's edit): open_door "Open door" 4.8s +1s, sounds creak`,
    "tried: raised light (abc1234)",
    "camera: { t: 4, p: [0, 2, 5] } (free cam)",
  ])
    assert.ok(one.includes(line), `n1 --cam lacks: ${line}\n${one}`);
  assert.ok(!report(dir, "n1").includes("camera:"), "the camera only with --cam");
  const two = report(dir, "n2");
  assert.match(two, /^## #2 n2 00:05\.000 shot 3 \(BACK TO YOU: the creator answered\)$/m);
  assert.ok(two.includes("creator answered: still slow, 20% more"));
  assert.ok(two.includes("the creator asked you to remember this (every film)"));
  assert.ok(report(dir, "n3").includes("you asked: iron or wooden door?"));
  assert.match(report(dir, "--done"), /^3 notes of 3,/);
  assert.match(report(dir, "--state", "open"), /^1 note of 3,/);
});

test("pictures the creator pasted are named as theirs, apart from the film's own frames", () => {
  const dir = film([
    note("r", 5, "2026-11-06T10:00:00Z", {
      img: "notes/img/r.jpg",
      refs: ["notes/img/r_r0.jpg", "notes/img/r_r1.jpg"],
    }),
  ]);
  assert.match(report(dir), /^#1 r 00:05\.000 shot 1 .*\[2 reference pictures\] note at 5$/m);
  const one = report(dir, "r");
  assert.ok(
    one.includes(
      `reference 1 (pasted by the creator, not the film): ${dir.replaceAll("\\", "/")}/notes/img/r_r0.jpg`,
    ),
    one,
  );
  assert.ok(one.includes("reference 2 (pasted by the creator, not the film):"), one);
});

test("a note seen through the free camera prints that camera without --cam: the angle is what it is about", () => {
  const cam = { line: "p: [1, 2, 3], l: [0, 0, 0], fov: 40" };
  const dir = film([
    note("f", 4, "2026-11-06T10:00:00Z", { freeCam: true, cam }),
    note("s", 5, "2026-11-06T10:01:00Z", { cam }),
  ]);
  assert.ok(report(dir, "f").includes(`seen through the free camera: ${cam.line}`));
  assert.ok(!report(dir, "s").includes("camera"));
});

test("a note says how the creator heard and saw it when that was not the plain studio", () => {
  const ctx = (extra) => ({ shot: { from: 0, to: 9, into: 4 }, voice: {}, ...extra });
  const dir = film([
    note("m", 4, "2026-11-06T10:00:00Z", {
      context: ctx({ muted: true, view: { phone: true, screen: [412, 915] } }),
    }),
    note("q", 5, "2026-11-06T10:01:00Z", { context: ctx({ volume: 0.25 }) }),
    note("d", 6, "2026-11-06T10:02:00Z", {
      context: ctx({ view: { phone: false, screen: [1920, 1080] } }),
    }),
  ]);
  const m = report(dir, "m");
  assert.ok(m.includes("heard: the studio was MUTED"), m);
  assert.ok(m.includes("seen on a phone, screen 412x915"), m);
  assert.ok(report(dir, "q").includes("heard: the studio at 25% volume"));
  assert.doesNotMatch(report(dir, "d"), /heard:|phone/);
});

test("the ask to remember names the lesson topics there are, so a rule joins its topic's file", () => {
  const dir = film([note("r", 4, "2026-11-06T10:00:00Z", { remember: { scope: "all", at: "t" } })]);
  mkdirSync(join(dir, "lessons/craft"), { recursive: true });
  writeFileSync(join(dir, "lessons/sound.md"), "---\nwhen: sound\n---\n## Doors creak\n");
  writeFileSync(join(dir, "lessons/craft/walk.md"), "---\nwhen: walks\n---\n## Feet lock\n");
  const out = execFileSync("bun", [REPORT], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, MC_LESSONS: join(dir, "lessons") },
  });
  assert.match(out, /topics now: craft\/walk, sound;/);
});

test("a note answered and waiting, that the creator asked to remember, still names the lesson file its rule may join", async () => {
  const { lessonsFor } = await import("../src/lessons.mjs");
  const dir = film([
    note("a", 4, "2026-11-06T10:00:00Z", {
      text: "tay lệch",
      state: "check",
      done: true,
      fixes: [{ what: "x", at: "t" }],
      remember: { scope: "all", at: "t" },
    }),
  ]);
  const lessons = join(dir, "lessons");
  mkdirSync(lessons);
  writeFileSync(join(lessons, "hands.md"), "# Hands\n\n## Grip\n");
  await lessonsFor([{ id: "a", text: "tay lệch" }], {
    dir: lessons,
    cache: join(dir, "notes/lessons-cache.json"),
    judge: (_, pool) => Promise.resolve(pool.map((x) => [1, x, 0.9])),
  });
  const out = execFileSync("bun", [REPORT, "a"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, MC_LESSONS: lessons },
  });
  assert.ok(out.includes("lesson: lessons/hands.md, its headings by line:"), out);
});

test("a note in full names the lesson files Jev picked with every heading's line, marks the unsure, and stays quiet when none fits", async () => {
  const { lessonsFor } = await import("../src/lessons.mjs");
  const dir = film([
    note("a", 4, "2026-11-06T10:00:00Z", { text: "tay lệch" }),
    note("b", 5, "2026-11-06T10:01:00Z", { text: "đẹp rồi" }),
  ]);
  const lessons = join(dir, "lessons");
  mkdirSync(lessons);
  writeFileSync(
    join(lessons, "hands.md"),
    "# Hands\n\n## Grip\nwhy\n\n## Fingers stay on the prop\nwhy\nmore\n",
  );
  writeFileSync(join(lessons, "free.md"), "tay cầm đồ phải bám theo rig\n");
  const fits = { "lessons/hands.md": 0.9, "lessons/free.md": 0.5 };
  const judge = (text, pool, show) =>
    Promise.resolve(
      pool
        .map((x) => [text === "tay lệch" ? (fits[x.path] ?? 0) : 0, x])
        .sort((p, q) => q[0] - p[0])
        .map(([p, x], i) => (i < show ? [p, x, p] : [p, x])),
    );
  await lessonsFor(
    [
      { id: "a", text: "tay lệch" },
      { id: "b", text: "đẹp rồi" },
    ],
    {
      dir: lessons,
      cache: join(dir, "notes/lessons-cache.json"),
      judge,
    },
  );
  const out = (id) =>
    execFileSync("bun", [REPORT, id], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, MC_LESSONS: lessons },
    });
  const a = out("a");
  assert.ok(
    a.includes(
      "lesson: lessons/hands.md, its headings by line:\n  1 # Hands\n  3 ## Grip\n  6 ## Fingers stay on the prop\nlesson (maybe): lessons/free.md\n",
    ),
    a,
  );
  assert.ok(
    a.includes("only the file name and headings by line") &&
      a.includes("read those files directly"),
    a,
  );
  assert.ok(!out("b").includes("lessons: Jev says none fits"), out("b"));
});

test("the index paginates all states oldest first without repeating notes", () => {
  const iso = (i) => `2026-11-06T10:${String(i).padStart(2, "0")}:00Z`;
  const list = Array.from({ length: 28 }, (_, i) => {
    const id = `n${String(i + 1).padStart(2, "0")}`;
    const state = i === 0 ? "done" : i === 1 ? "check" : "open";
    return note(id, i + 1, iso(i), { state });
  });
  const dir = film(list.toReversed());

  const def = report(dir);
  assert.match(def, /^#1 n01 .*\[done\]/m);
  assert.match(def, /^#15 n15 /m);
  assert.doesNotMatch(def, /^#16 n16 /m);
  assert.match(def, /bun run notes --page 2/);
  const pageTwo = JSON.parse(report(dir, "--page", "2", "--json"));
  assert.deepEqual(
    pageTwo.notes.map((n) => n.id),
    list.slice(15).map((n) => n.id),
  );
  assert.deepEqual(
    [pageTwo.total, pageTwo.page, pageTwo.limit, pageTwo.pages, pageTwo.nextPage],
    [28, 2, 15, 2, null],
  );
});

test("--limit N sets page size and next-page hints preserve active flags", () => {
  const iso = (i) => `2026-11-06T10:${String(i).padStart(2, "0")}:00Z`;
  const dir = film(
    Array.from({ length: 5 }, (_, i) =>
      note(`n${i + 1}`, i + 1, iso(i), {
        shot: i + 1,
        ...(i === 4 ? { fixes: [{ what: "fixed", checkpoint: "a", at: "t" }] } : {}),
      }),
    ),
  );

  const few = report(dir, "--limit", "2");
  assert.match(few, /Page 1\/3/);
  assert.match(few, /^#2 n2 /m);
  assert.doesNotMatch(few, /^#3 n3 /m);
  assert.match(few, /bun run notes --limit 2 --page 2/);

  const kept = report(dir, "--done", "--sort", "film", "--limit", "2");
  assert.match(kept, /bun run notes --done --sort film --limit 2 --page 2/);
});

test("--near includes both exact decimal boundaries", () => {
  const dir = film([
    note("left", 0.3, "2026-11-01"),
    note("right", 0.5, "2026-11-02"),
    note("outside", 0.299, "2026-11-03"),
  ]);
  const out = JSON.parse(report(dir, "--near", "0.4", "--within", "0.1", "--json"));
  assert.deepEqual(
    out.notes.map((note) => note.id),
    ["left", "right"],
  );
});

test("category, rating, reference direction and key action can be filtered together", () => {
  const dir = film([
    note("qualified", 3, "2026-11-01", {
      text: "Open the umbrella on this word",
      types: ["transition", "motion-blur"],
      rating: 8,
      refDirection: "more",
      keyAction: true,
    }),
    note("othercat", 3, "2026-11-02", {
      type: "acting",
      rating: 8,
      refDirection: "more",
      keyAction: true,
    }),
    note("otherscore", 4, "2026-11-03", {
      type: "transition",
      rating: 9,
      refDirection: "more",
      keyAction: true,
    }),
    note("opposite", 4, "2026-11-04", {
      type: "transition",
      rating: 8,
      refDirection: "less",
      keyAction: true,
    }),
    note("notaction", 5, "2026-11-05", { type: "transition", rating: 8, refDirection: "more" }),
  ]);
  const filters = [
    "--type",
    "transition",
    "--type",
    "motion-blur",
    "--rating",
    "8",
    "--ref-direction",
    "more",
    "--key-action",
    "yes",
  ];
  const { notes } = JSON.parse(report(dir, ...filters, "--json"));
  assert.deepEqual(
    notes.map(({ id, types, rating, refDirection, keyAction }) => ({
      id,
      types,
      rating,
      refDirection,
      keyAction,
    })),
    [
      {
        id: "qualified",
        types: ["transition", "motion-blur"],
        rating: 8,
        refDirection: "more",
        keyAction: true,
      },
    ],
  );
  const fields = /\[Transition, Motion blur, 8\/10, More like ref, Key action\]/;
  assert.match(report(dir, ...filters), fields);
  assert.match(report(dir, "qualified", "--no-lessons"), fields);
  assert.match(report(dir, "--key-action", "no"), /^#5 notaction /m);
});

test("review scores are distinct from the original rating and keep the fix history", () => {
  const dir = film([
    note("revised", 3, "2026-11-01", {
      types: ["transition"],
      rating: 8,
      state: "done",
      fixes: [
        {
          what: "Extended the transition",
          at: "2026-11-02",
          review: { rating: 6, template: "closer-to-ref", at: "2026-11-03" },
        },
        {
          what: "Matched the reference",
          at: "2026-11-04",
          review: { rating: 9, text: "Looks smooth now", at: "2026-11-05" },
        },
      ],
      asks: [{ text: "Review: 6/10. More like ref.", at: "2026-11-03" }],
    }),
    note("original", 4, "2026-11-02", { types: ["transition"], rating: 9 }),
  ]);
  const out = report(dir, "--type", "transition", "--rating", "8", "--review-rating", "9");
  assert.match(out, /^#1 revised .*\[Transition, 8\/10, Last review 9\/10, .*done\]/m);
  assert.match(out, /review: 9\/10.*Looks smooth now/);
  assert.doesNotMatch(out, /^#2 original /m);
  const detail = report(dir, "revised", "--no-lessons");
  assert.match(detail, /creator answered: Review: 6\/10.*More like ref/);
  assert.match(detail, /review: 9\/10.*Looks smooth now/);
});

test("reference focus combines purpose, template, video, priority and topic filters", () => {
  const compareVideo = { path: "references/original.mp4", category: "reference", layout: "single" };
  const dir = film([
    note("focus", 3, "2026-11-01", {
      purpose: "reference",
      refTemplate: "match-transition",
      types: ["transition"],
      rating: 10,
      compareVideo,
    }),
    note("fix", 3, "2026-11-02", {
      types: ["transition"],
      rating: 10,
      fixes: [{ what: "", rating: 0, at: "2026-11-03" }],
      compareVideo,
    }),
  ]);
  const filtered = report(
    dir,
    "--purpose",
    "reference",
    "--ref-template",
    "match-transition",
    "--video",
    compareVideo.path,
    "--type",
    "transition",
    "--rating",
    "10",
  );
  assert.match(filtered, /Reference focus.*Match the transition.*Priority 10\/10/);
  assert.doesNotMatch(filtered, /^#2 fix /m);
  const rows = JSON.parse(report(dir, "--purpose", "feedback", "--ai-rating", "0", "--json")).notes;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "fix");
  assert.equal(rows[0].fixes[0].rating, 0);
});

test("automatic reference purpose does not make a blank draft savable", () => {
  assert.equal(hasFeedback({}), false);
  assert.deepEqual(feedbackForSave({ rating: 10 }, "reference"), {
    rating: 10,
    purpose: "reference",
  });
  assert.deepEqual(feedbackForSave({ purpose: "feedback", rating: 10 }, "reference"), {
    rating: 10,
  });
  const ranked = withFeedbackShortcut({}, { kind: "rating", rating: 10 });
  assert.equal(hasFeedback(ranked), true);
  assert.equal(hasFeedback(withFeedbackShortcut(ranked, { kind: "rating", rating: 10 })), false);
});

test("note intake requires words or a selected feedback field", () => {
  const note = { id: "test", t: 3, text: "   " };
  assert.equal(NoteIn.safeParse({ note }).success, false);
  const accepted = NoteIn.parse({
    note: { ...note, purpose: "reference", refTemplate: "match-transition" },
  });
  assert.equal(accepted.note.text, "Reference focus · Match the transition");
  assert.equal(
    NoteIn.safeParse({ note: { ...note, refTemplate: "match-transition" } }).success,
    false,
  );
  assert.equal(
    NoteIn.safeParse({ note: { ...note, purpose: "reference", refDirection: "less" } }).success,
    false,
  );
});

test("note type, recorded timeline, creation time and state filters compose before pagination", () => {
  const dir = film([
    note("legacy", 12, "2026-11-01"),
    note("old", 13, "2026-11-02", { type: "sfx", state: "check" }),
    note("near", 11, "2026-11-03", { type: "sfx", state: "check" }),
    note("new", 13, "2026-11-04", { type: "sfx", state: "check" }),
    note("done", 12, "2026-11-05", { type: "sfx", done: true }),
    note("far", 15, "2026-11-06", { type: "sfx", state: "check" }),
  ]);
  const filters = ["--type", "sfx", "--state", "check", "--near", "0:12", "--within", "1"];
  const query = (...args) => JSON.parse(report(dir, ...args, "--json"));
  const ids = (...args) => query(...args).notes.map((n) => n.id);
  assert.deepEqual(ids(...filters, "--since", "2026-11-03", "--sort", "film-reverse"), [
    "new",
    "near",
  ]);
  assert.deepEqual(ids(...filters, "--until", "2026-11-03", "--sort", "film", "--limit", "1"), [
    "near",
  ]);
  assert.deepEqual(
    ids(...filters, "--until", "2026-11-03", "--sort", "film", "--limit", "1", "--page", "2"),
    ["old"],
  );
  assert.deepEqual(ids("--from", "11", "--to", "0:12", "--sort", "newest"), [
    "done",
    "near",
    "legacy",
  ]);
  assert.deepEqual(
    query("--type", "normal").notes.map((n) => [n.id, n.type]),
    [["legacy", "normal"]],
  );
  assert.deepEqual(ids("--state", "done"), ["done"]);
});

test("--shot N also honors --limit and keeps the shot filter on the next page", () => {
  const iso = (i) => `2026-11-06T10:${String(i).padStart(2, "0")}:00Z`;
  const dir = film([note("s1", 1, iso(0), { shot: 4 }), note("s2", 2, iso(1), { shot: 4 })]);
  const shotCap = report(dir, "--shot", "4", "--limit", "1");
  assert.match(shotCap, /^## #1 s1 /m);
  assert.doesNotMatch(shotCap, /^## #2 s2 /m);
  assert.match(shotCap, /bun run notes --shot 4 --limit 1 --page 2/);
});

test("the index prints the full text and thread, flags SFX and reopened states", () => {
  const longText = `${"x".repeat(118)}🔥 tail\nAnother line about the same cut`;
  const dir = film([
    note("pln", 3, "2026-11-06T10:00:00Z", {
      fixes: [{ what: "nudged", checkpoint: "a", at: "2026-11-06T11:00:00Z" }],
    }),
    note("ans", 4, "2026-11-06T10:01:00Z", {
      fixes: [{ what: "nudged the earlier cut", rating: 8, checkpoint: "a", at: "2026-11-06T11:00:00Z" }],
      asks: [{ text: "more", at: "2026-11-06T12:00:00Z" }],
    }),
    note("rew", 5, "2026-11-06T10:02:00Z", {
      text: "better framing please",
      fixes: [{ what: "widened", checkpoint: "b", at: "2026-11-06T11:00:00Z" }],
      edits: [{ was: "framing please", at: "2026-11-06T12:00:00Z" }],
    }),
    note("lng", 6, "2026-11-06T10:03:00Z", { text: longText, type: "sfx" }),
  ]);

  const out = report(dir);
  assert.match(out, /^#1 pln .* \[tried 1x, back to you\] /m);
  assert.match(out, /^#2 ans .* \[AI 8\/10, tried 1x, creator answered 1x, back to you\] /m);
  assert.match(out, /^#3 rew .* \[tried 1x, back to you: reworded\] /m);
  assert.match(out, /^#4 lng .* \[SFX\] /m);
  assert.ok(out.includes(longText), out);
  assert.match(out, /tried: AI 8\/10 · nudged the earlier cut/);
  assert.match(out, /creator answered: more/);
  const detail = report(dir, "lng");
  assert.match(detail, /^## #4 lng .*\[SFX\]/m);
  assert.ok(detail.includes(`NOTE: ${longText}`), detail);
});

test("--sort reorders list output across written, back, film, and newest", () => {
  const dir = film([
    note("a", 30, "2026-11-06T10:00:00Z"),
    note("b", 10, "2026-11-06T10:01:00Z"),
    note("c", 20, "2026-11-06T10:02:00Z", {
      fixes: [{ what: "fixed", checkpoint: "a", at: "2026-11-06T11:00:00Z" }],
      asks: [{ text: "still off", at: "2026-11-06T12:00:00Z" }],
    }),
    note("d", 5, "2026-11-06T10:03:00Z", { state: "done", done: true }),
  ]);
  const ids = (txt) => [...txt.matchAll(/^#\d+ (\w+) /gm)].map((m) => m[1]);

  const backOut = report(dir, "--sort", "back");
  assert.deepEqual(ids(backOut), ["c", "a", "b", "d"]);
  assert.match(backOut.trim().split("\n").at(-1), /^next: bun run notes c /);

  assert.deepEqual(ids(report(dir, "--sort", "back", "--done")), ["c", "a", "b", "d"]);

  const filmOut = report(dir, "--sort", "film");
  assert.deepEqual(ids(filmOut), ["d", "b", "c", "a"]);
  assert.match(filmOut.trim().split("\n").at(-1), /^next: bun run notes b /);

  assert.deepEqual(ids(report(dir, "--sort", "newest")), ["d", "c", "b", "a"]);
  assert.deepEqual(ids(report(dir, "--sort", "written")), ["a", "b", "c", "d"]);
});

test("--sort reorders explicit IDs in detail mode, and done detail ends cleanly", () => {
  const dir = film([
    note("a", 30, "2026-11-06T10:00:00Z"),
    note("c", 20, "2026-11-06T10:01:00Z"),
    note("d", 5, "2026-11-06T10:02:00Z", { state: "done", done: true }),
  ]);
  const detFilm = report(dir, "a", "c", "--sort", "film");
  assert.ok(detFilm.indexOf("## #2 c ") < detFilm.indexOf("## #1 a "), detFilm);

  const detDone = report(dir, "d");
  assert.match(
    detDone.trim().split("\n").at(-1),
    /^next: these notes are done; to-fix notes: bun run notes --purpose feedback --state open$/,
  );
});

for (const [args, want] of [
  [["--sort", "priority"], /unknown --sort "priority": expected .*film-reverse/],
  [["--sort", "-1"], /unknown --sort "-1": expected .*film-reverse/],
  [["--limit", "-1"], /--limit/],
  [["--limit", "0"], /--limit/],
  [["--limit", "200"], /--limit/],
  [["--limit", "abc"], /--limit/],
  [["--limit", "1.5"], /--limit/],
  [["--shot", "abc"], /--shot/],
  [["--shot", "-1"], /--shot/],
  [["--page", "0"], /--page/],
  [["--type", "bad"], /--type/],
  [["--type", "normal", "--type", "sfx"], /--type normal/],
  [["--rating", "11"], /--rating/],
  [["--rating", "0"], /--rating/],
  [["--review-rating", "0"], /--review-rating/],
  [["--ref-direction", "bad"], /--ref-direction/],
  [["--key-action", "bad"], /--key-action/],
  [["--state", "bad"], /--state/],
  [["--near", "1:99"], /--near/],
  [["--within", "1"], /--within requires --near/],
  [["--since", "someday"], /--since/],
  [["--since", "2026-02-30"], /--since/],
  [["--until", "2026-11-31T16:30:00-08:00"], /--until/],
  [["--from", "4", "--to", "3"], /--from must be/],
  [["-1"], /unknown option -1:/],
  [["a", "--shot", "1"], /give note IDs or --shot N, not both/],
  [["a", "--limit", "1"], /give note IDs or --limit N, not both/],
]) {
  test(`notes rejects ${args.join(" ")} before checking the film`, () => {
    const r = spawnSync("bun", [REPORT, ...args], { cwd: tmpdir(), encoding: "utf8" });
    assert.equal(r.status, 2, `${args.join(" ")} -> ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, want);
  });
}

test("notes help is available outside a film project", () => {
  const help = spawnSync("bun", [REPORT, "--help"], { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--sort.*--limit/s);
});

test("notes CLI reads both project and global lessons, outputs both with scopes, names both in remember prompt, and tells scoped keys", async () => {
  const { execFile } = await import("node:child_process");
  const { createServer } = await import("node:http");
  const { promisify } = await import("node:util");
  const { lessonsFor } = await import("../src/lessons.mjs");
  const execFileAsync = promisify(execFile);
  const root = mkdtempSync(join(tmpdir(), "dual-lessons-report-"));
  const globalDir = join(root, "global-lessons");
  const filmDir = join(root, "films/cell-break");
  const projectDir = join(filmDir, "lessons");
  mkdirSync(globalDir, { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(join(filmDir, "notes"), { recursive: true });
  mkdirSync(join(filmDir, "renders/live"), { recursive: true });

  writeFileSync(
    join(globalDir, "camera.md"),
    "---\nwhen: camera\n---\n# Global Camera\n\n## Never roll the camera\n",
  );
  writeFileSync(
    join(globalDir, "hands.md"),
    "---\nwhen: hands\n---\n# Global Hands\n\n## Match grip\n",
  );
  writeFileSync(
    join(projectDir, "camera.md"),
    "---\nwhen: shot 3\n---\n# Cell Camera\n\n## Cut on landing\n",
  );
  writeFileSync(
    join(projectDir, "props.md"),
    "---\nwhen: desk\n---\n# Cell Props\n\n## Desk stays bolted\n",
  );

  const notes = [
    note("a", 4, "2026-11-06T10:00:00Z", {
      remember: { scope: "film", at: "2026-11-06T10:00:01Z" },
    }),
  ];
  writeFileSync(join(filmDir, "notes/notes.jsonl"), `${JSON.stringify(notes[0])}\n`);

  await lessonsFor([{ id: "a", text: notes[0].text }], {
    dir: globalDir,
    projectDir,
    cache: join(filmDir, "notes/lessons-cache.json"),
    judge: async (_, pool) =>
      pool
        .map((x) => {
          if (x.scope === "film" && x.rel === "camera.md") return [0.95, x, 1.0];
          if (x.scope === "all" && x.rel === "camera.md") return [0.7, x, 0.5];
          if (x.scope === "all" && x.rel === "hands.md") return [0.85, x, 0.9];
          return [0.1, x, 0.1];
        })
        .sort((a, b) => b[0] - a[0]),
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
    const { stdout: out } = await execFileAsync("bun", [REPORT, "a"], {
      cwd: filmDir,
      encoding: "utf8",
      env: { ...process.env, MC_LESSONS: globalDir },
    });
    assert.ok(out.includes("lesson (this film): lessons/camera.md, its headings by line:"), out);
    assert.ok(out.includes("6 ## Cut on landing"), out);
    assert.ok(
      out.includes("lesson (every film): ../../global-lessons/hands.md, its headings by line:"),
      out,
    );
    assert.ok(out.includes("6 ## Match grip"), out);
    assert.ok(
      out.includes(
        "lesson (every film, maybe): ../../global-lessons/camera.md, its headings by line:",
      ),
      out,
    );
    assert.ok(out.includes("6 ## Never roll the camera"), out);
    assert.ok(out.includes("lessons/<topic>.md"), out);
    assert.ok(out.includes("../../global-lessons/<topic>.md"), out);
    assert.ok(out.includes("camera, props"), out);
    assert.ok(out.includes("camera, hands"), out);

    const lessonTell = told.find((e) => Array.isArray(e.lessons));
    assert.ok(lessonTell, JSON.stringify(told));
    assert.deepEqual(lessonTell.lessons, ["film:camera.md", "all:hands.md", "all:camera.md"]);
    assert.ok(lessonTell.say.includes("camera.md (this film)"), lessonTell.say);
    assert.ok(lessonTell.say.includes("hands.md (every film)"), lessonTell.say);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("notes CLI outputs nested subfolder lessons from both scopes and prints nested-folder usage", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { lessonsFor } = await import("../src/lessons.mjs");
  const execFileAsync = promisify(execFile);
  const root = mkdtempSync(join(tmpdir(), "nested-lessons-cli-"));
  const globalDir = join(root, "global-lessons");
  const filmDir = join(root, "films/cell-break");
  const projectDir = join(filmDir, "lessons");
  mkdirSync(join(globalDir, "sound/foley"), { recursive: true });
  mkdirSync(join(projectDir, "craft/camera"), { recursive: true });
  mkdirSync(join(filmDir, "notes"), { recursive: true });

  writeFileSync(
    join(globalDir, "sound/foley/steps.md"),
    "---\nwhen: steps\n---\n# Steps\n\n## Match block\n",
  );
  writeFileSync(
    join(projectDir, "craft/camera/handheld.md"),
    "---\nwhen: cam\n---\n# Handheld\n\n## Soft micro pan\n",
  );
  const n = note("a", 2, "2026-11-06T10:00:00Z", {
    remember: { scope: "film", at: "2026-11-06T10:00:01Z" },
  });
  writeFileSync(join(filmDir, "notes/notes.jsonl"), `${JSON.stringify(n)}\n`);

  await lessonsFor([{ id: "a", text: n.text }], {
    dir: globalDir,
    projectDir,
    cache: join(filmDir, "notes/lessons-cache.json"),
    judge: async (_, pool) => pool.map((x) => [0.95, x, 1.0]),
  });

  try {
    const { stdout: out } = await execFileAsync("bun", [REPORT, "a"], {
      cwd: filmDir,
      encoding: "utf8",
      env: { ...process.env, MC_LESSONS: globalDir },
    });
    assert.ok(out.includes("lesson (this film): lessons/craft/camera/handheld.md"), out);
    assert.ok(out.includes("lesson (every film): ../../global-lessons/sound/foley/steps.md"), out);
    assert.ok(out.includes("craft/camera/handheld"), out);
    assert.ok(out.includes("sound/foley/steps"), out);
    assert.ok(out.includes("nested subfolders ok"), out);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
