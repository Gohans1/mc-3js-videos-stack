import assert from "node:assert/strict";
import { test } from "node:test";

import { applyChange, noteState, noteThread } from "../src/note-state.mjs";

const note = (extra = {}) => ({ id: "a", text: "the door slam is late", ...extra });
const submitFix = (n, fix, at) => {
  const claimAt = "2026-11-29T01:00:00.000Z";
  assert.deepEqual(applyChange(n, { claim: true }, claimAt), { ok: true });
  return applyChange(n, { fix }, at);
};

test("claim starts one clock, and a submitted fix keeps only that attempt's elapsed time", () => {
  const n = note();
  const startedAt = "2026-11-29T01:00:01.250Z";
  const submittedAt = "2026-11-29T01:00:08.500Z";
  const fix = { rating: 9 };

  assert.match(applyChange(n, { fix }, submittedAt).why, /claim this note first/);
  assert.equal(n.fixes, undefined);
  assert.deepEqual(applyChange(n, { claim: true }, startedAt), { ok: true });
  assert.equal(noteState(n), "fixing");
  assert.equal(n.done, false);
  assert.match(applyChange(n, { claim: true }, submittedAt).why, /already being fixed/);
  assert.equal(n.claimedAt, startedAt);
  assert.deepEqual(applyChange(n, { fix }, submittedAt), { ok: true });
  assert.equal(noteState(n), "check");
  assert.equal(n.claimedAt, undefined);
  assert.deepEqual(n.fixes[0].work, { startedAt, elapsedMs: 7250 });
  assert.deepEqual(noteThread(n).at(-1).work, n.fixes[0].work);
  assert.deepEqual(
    applyChange(n, { review: { fixAt: submittedAt, rating: 5 } }, "2026-11-29T01:01:00.000Z"),
    { ok: true },
  );
  assert.equal(noteState(n), "open");
  assert.deepEqual(n.fixes[0].work, { startedAt, elapsedMs: 7250 });
});

test("release, a question, and a rewritten note each clear an active claim", () => {
  const n = note();
  const startedAt = "2026-11-29T01:00:00.000Z";
  const at = "2026-11-29T01:00:30.000Z";

  for (const change of [{ release: true }, { text: "move the whole effect" }, { done: false }]) {
    assert.deepEqual(applyChange(n, { claim: true }, startedAt), { ok: true });
    assert.deepEqual(applyChange(n, change, at), { ok: true });
    assert.equal(noteState(n), "open");
    assert.equal(n.claimedAt, undefined);
  }
  assert.match(applyChange(n, { release: true }, at).why, /no active claim/);
  applyChange(n, { claim: true }, startedAt);
  assert.deepEqual(applyChange(n, { fix: { ask: true, what: "Which part?" } }, at), { ok: true });
  assert.equal(noteState(n), "check");
  assert.equal(n.claimedAt, undefined);
});

test("a fix prepared under an earlier claim cannot finish a restarted attempt", () => {
  const n = note();
  const original = "2026-11-29T01:00:00.000Z";
  const restarted = "2026-11-29T01:01:00.000Z";
  const submitted = "2026-11-29T01:01:05.000Z";
  assert.deepEqual(applyChange(n, { claim: true }, original), { ok: true });
  assert.deepEqual(applyChange(n, { release: true }), { ok: true });
  assert.deepEqual(applyChange(n, { claim: true }, restarted), { ok: true });

  assert.match(
    applyChange(n, { fix: { rating: 9, claimedAt: original } }, submitted).why,
    /claim changed/,
  );
  assert.equal(n.claimedAt, restarted);
  assert.equal(n.fixes, undefined);

  assert.deepEqual(applyChange(n, { fix: { rating: 9, claimedAt: restarted } }, submitted), {
    ok: true,
  });
  assert.deepEqual(n.fixes[0].work, { startedAt: restarted, elapsedMs: 5000 });
  assert.equal(n.fixes[0].claimedAt, undefined);
});

test("a fix from the AI waits for the creator's check, and only the check closes it", () => {
  const n = note();
  assert.equal(noteState(n), "open");
  assert.deepEqual(submitFix(n, { rating: 7 }, "t1"), { ok: true });
  assert.equal(noteState(n), "check");
  assert.equal(n.done, true, "scripts that only know done leave it alone while it waits");
  assert.deepEqual(applyChange(n, { approve: true }, "t2"), { ok: true });
  assert.equal(noteState(n), "done");
  assert.equal(n.approved, "t2");
});

test("approving a note nobody has answered yet is refused with the reason", () => {
  const n = note();
  const r = applyChange(n, { approve: true }, "t1");
  assert.equal(r.ok, false);
  assert.match(r.why, /nothing to approve/);
  assert.equal(noteState(n), "open");
});

test("reference cues stay outside the repair and approval workflow", () => {
  const n = note({ purpose: "reference" });
  for (const change of [{ claim: true }, { fix: { rating: 9 } }, { done: true }]) {
    const result = applyChange(n, change, "t1");
    assert.equal(result.ok, false);
    assert.match(result.why, /reference cue/);
  }
  assert.equal(noteState(n), "open");
  assert.equal(n.fixes, undefined);
});

test("eight reopens a fix with the creator's feedback, nine closes the next fix", () => {
  const n = note();
  submitFix(n, { rating: 7 }, "t1");
  assert.deepEqual(
    applyChange(
      n,
      {
        review: {
          fixAt: "t1",
          rating: 8,
          template: "transition-timing",
          text: "  Cut one frame later. ",
        },
      },
      "t2",
    ),
    { ok: true },
  );
  assert.equal(noteState(n), "open");
  assert.equal(n.done, false);
  assert.deepEqual(n.fixes[0].review, {
    rating: 8,
    template: "transition-timing",
    text: "Cut one frame later.",
    at: "t2",
  });
  assert.deepEqual(noteThread(n).at(-1), {
    by: "creator",
    text: "Review: 8/10. Fix the transition timing. Cut one frame later.",
    at: "t2",
  });

  submitFix(n, { rating: 9 }, "t3");
  assert.deepEqual(applyChange(n, { review: { fixAt: "t3", rating: 9 } }, "t4"), { ok: true });
  assert.equal(noteState(n), "done");
  assert.equal(n.approved, "t4");
  assert.deepEqual(n.fixes[1].review, { rating: 9, at: "t4" });
  assert.equal(n.asks.length, 1);
});

test("a score never mutates a different fix or an AI question", () => {
  const n = note();
  submitFix(n, { rating: 7 }, "t1");
  applyChange(n, { again: "try a different cut" }, "t2");
  submitFix(n, { rating: 9 }, "t3");
  assert.match(applyChange(n, { review: { fixAt: "t1", rating: 10 } }, "t3").why, /changed/);
  assert.equal(noteState(n), "check");
  assert.equal(
    n.fixes.some((fix) => fix.review),
    false,
  );
  applyChange(n, { again: "check the sound of that door" }, "t4");
  applyChange(n, { fix: { what: "the iron door?", ask: true } }, "t5");
  assert.match(applyChange(n, { review: { fixAt: "t5", rating: 10 } }, "t6").why, /question/);
  assert.equal(noteState(n), "check");
  assert.equal(n.fixes[2].review, undefined);
});

test("needs work: the creator's words join the thread and the note is the AI's again, its first words kept", () => {
  const n = note();
  submitFix(n, { what: "slam 0.3 s earlier", rating: 7 }, "t1");
  applyChange(n, { again: "better, still a hair late" }, "t2");
  assert.equal(noteState(n), "open");
  assert.equal(n.done, false);
  assert.equal(n.text, "the door slam is late");
  assert.deepEqual(
    noteThread(n).map((m) => [m.by, m.text]),
    [
      ["creator", "the door slam is late"],
      ["ai", "slam 0.3 s earlier"],
      ["creator", "better, still a hair late"],
    ],
  );
});

test("a question from the AI waits for the creator's answer, which cannot be an approval", () => {
  const n = note();
  applyChange(n, { fix: { what: "the iron door or the wooden one?", ask: true } }, "t1");
  assert.equal(noteState(n), "check");
  assert.equal(applyChange(n, { approve: true }, "t2").ok, false);
  applyChange(n, { again: "the iron one" }, "t3");
  assert.equal(noteState(n), "open");
});

test("done again replaces a pending fix, but never an unanswered question", () => {
  const n = note();
  submitFix(n, { what: "first try", rating: 6 }, "t1");
  assert.deepEqual(applyChange(n, { fix: { what: "second try", rating: 9 } }, "t2"), { ok: true });
  assert.equal(noteState(n), "check");
  assert.deepEqual(
    n.fixes.map((fix) => [fix.what, fix.at]),
    [
      ["first try", "t1"],
      ["second try", "t2"],
    ],
  );
  assert.deepEqual(applyChange(n, { fix: { amend: true, what: "as it is now" } }, "t2b"), {
    ok: true,
  });
  assert.deepEqual([n.fixes.at(-1).what, n.fixes.at(-1).rating], ["as it is now", 9]);
  assert.match(
    applyChange(n, { review: { fixAt: "t2", rating: 10 } }, "t3").why,
    /this fix changed/,
  );
  const stale = applyChange(n, { review: { fixAt: "t1", rating: 10 } }, "t3");
  assert.match(stale.why, /this fix changed/);
  assert.match(applyChange(n, { fix: { what: "which door?", ask: true } }, "t4").why, /waits for/);

  const asked = note();
  applyChange(asked, { claim: true }, "2026-11-29T01:00:00.000Z");
  applyChange(asked, { fix: { what: "which door?", ask: true } }, "t1");
  assert.match(applyChange(asked, { fix: { rating: 9 } }, "t2").why, /your question/);
  assert.equal(asked.fixes.length, 1);
});

test("a note the creator closed takes no answer from the AI until they reopen it", () => {
  const n = note({ done: true, fixes: [{ what: "slam 0.3 s earlier", at: "t0" }] });
  const r = applyChange(n, { fix: { rating: 8 } }, "t1");
  assert.equal(r.ok, false);
  assert.match(r.why, /done/);
  assert.equal(n.fixes.length, 1);
  assert.deepEqual(
    applyChange(n, { done: true }, "t2"),
    { ok: true },
    "an old script marking it done again changes nothing",
  );
  assert.equal(n.fixes.length, 1);
  applyChange(n, { done: false }, "t3");
  assert.equal(submitFix(n, { rating: 8 }, "t4").ok, true);
});

test("notes written before states keep their meaning", () => {
  assert.equal(noteState(note({ done: true, fixes: [{ what: "x" }] })), "done");
  assert.equal(noteState(note({ done: false })), "open");
  const old = note({ done: true });
  applyChange(old, { done: false }, "t1");
  assert.equal(noteState(old), "open", "Reopen from a page loaded before states");
});

test("remember is the creator's to ask and the AI's to answer with what it kept and where", () => {
  const n = note();
  assert.match(applyChange(n, { learned: { what: "x" } }, "t0").why, /never asked/);
  applyChange(n, { remember: "all" }, "t1");
  assert.deepEqual(n.remember, { scope: "all", at: "t1" });
  applyChange(n, { learned: { what: "slams land on the frame the door shuts: check.mjs" } }, "t2");
  assert.equal(n.learned.what, "slams land on the frame the door shuts: check.mjs");
  applyChange(n, { remember: null }, "t3");
  assert.equal(n.remember, undefined);
});

test("changed words reopen the note and keep the old ones on record", () => {
  const n = note({ state: "done", done: true });
  applyChange(n, { text: "the slam AND the creak are late" }, "t1");
  assert.equal(noteState(n), "open");
  assert.deepEqual(n.edits, [{ at: "t1", was: "the door slam is late" }]);
});

test("a change the machine does not know is refused, not guessed at", () => {
  assert.equal(applyChange(note(), { frobnicate: 1 }, "t1").ok, false);
});

test("fix.cam keeps 0.1..179 fov and +/-pi roll and drops out-of-range values", () => {
  const n = note();
  assert.deepEqual(
    submitFix(
      n,
      { rating: 8, cam: { p: [0, 1, 2], l: [0, 1, 0], fov: 8.6, roll: 1.5 } },
      "t1",
    ),
    { ok: true },
  );
  assert.deepEqual(n.fixes[0].cam, { p: [0, 1, 2], l: [0, 1, 0], fov: 8.6, roll: 1.5 });

  const outOfRange = note({ id: "b" });
  submitFix(
    outOfRange,
    { rating: 8, cam: { p: [0, 1, 2], l: [0, 1, 0], fov: 0.05, roll: 3.5 } },
    "t1",
  );
  assert.deepEqual(outOfRange.fixes[0].cam, { p: [0, 1, 2], l: [0, 1, 0] });
});
