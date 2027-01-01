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
  const fix = { what: "0.3 s earlier" };

  assert.match(applyChange(n, { fix }, submittedAt).why, /claim this note first/);
  assert.equal(n.fixes, undefined);
  assert.deepEqual(applyChange(n, { claim: true }, startedAt), { ok: true });
  assert.equal(noteState(n), "fixing");
  assert.equal(n.done, false);
  assert.match(applyChange(n, { claim: true }, submittedAt).why, /already being fixed/);
  assert.equal(n.claimedAt, startedAt);
  assert.deepEqual(applyChange(n, { fix }, submittedAt), { ok: true });
  assert.equal(noteState(n), "done");
  assert.equal(n.claimedAt, undefined);
  assert.deepEqual(n.fixes[0].work, { startedAt, elapsedMs: 7250 });
  assert.deepEqual(noteThread(n).at(-1).work, n.fixes[0].work);
  assert.deepEqual(applyChange(n, { again: "later" }, "2026-11-29T01:01:00.000Z"), { ok: true });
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
    applyChange(n, { fix: { claimedAt: original } }, submitted).why,
    /claim changed/,
  );
  assert.equal(n.claimedAt, restarted);
  assert.equal(n.fixes, undefined);

  assert.deepEqual(applyChange(n, { fix: { claimedAt: restarted } }, submitted), {
    ok: true,
  });
  assert.deepEqual(n.fixes[0].work, { startedAt: restarted, elapsedMs: 5000 });
  assert.equal(n.fixes[0].claimedAt, undefined);
});

test("a fix from the AI closes the note", () => {
  const n = note();
  assert.deepEqual(submitFix(n, { what: "moved it" }, "t1"), { ok: true });
  assert.equal(noteState(n), "done");
  assert.equal(n.done, true);
});

test("reference cues stay outside the repair workflow", () => {
  const n = note({ purpose: "reference" });
  for (const change of [{ claim: true }, { fix: {} }, { options: { options: [] } }, { done: true }]) {
    const result = applyChange(n, change, "t1");
    assert.equal(result.ok, false);
    assert.match(result.why, /reference cue/);
  }
  assert.equal(noteState(n), "open");
  assert.equal(n.fixes, undefined);
});

test("an Always and a Rule are never repaired, and new words leave them what they are", () => {
  for (const purpose of ["always", "rule"]) {
    const n = note({ purpose });
    for (const change of [{ claim: true }, { fix: {} }, { options: { options: [] } }, { done: true }])
      assert.match(applyChange(n, change, "t1").why, /nothing to fix/);
    assert.deepEqual(applyChange(n, { text: "said better" }, "t2"), { ok: true });
    assert.deepEqual([n.purpose, n.text, noteState(n), n.fixes], [purpose, "said better", "open", undefined]);
  }
});

test("needs work: the creator's words join the thread and the note is the AI's again, its first words kept", () => {
  const n = note();
  submitFix(n, { what: "slam 0.3 s earlier" }, "t1");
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

test("a question from the AI waits for the creator's answer", () => {
  const n = note();
  applyChange(n, { fix: { what: "the iron door or the wooden one?", ask: true } }, "t1");
  assert.equal(noteState(n), "check");
  applyChange(n, { again: "the iron one" }, "t3");
  assert.equal(noteState(n), "open");
});

test("the fix handed in last can be changed, and nothing else answers a done note or an open question", () => {
  const n = note();
  submitFix(n, { what: "first try", after: "a.png" }, "t1");
  assert.match(applyChange(n, { fix: { what: "second try" } }, "t2").why, /note is done/);
  assert.match(applyChange(n, { fix: { what: "which door?", ask: true } }, "t2").why, /is done/);
  assert.deepEqual(applyChange(n, { fix: { amend: true, what: "as it is now" } }, "t2"), {
    ok: true,
  });
  assert.equal(noteState(n), "done");
  assert.deepEqual([n.fixes.at(-1).what, n.fixes.at(-1).after], ["as it is now", "a.png"]);

  const asked = note();
  applyChange(asked, { claim: true }, "2026-11-29T01:00:00.000Z");
  applyChange(asked, { fix: { what: "which door?", ask: true } }, "t1");
  assert.match(applyChange(asked, { fix: {} }, "t2").why, /waits for the creator/);
  assert.equal(asked.fixes.length, 1);
});

const twoOptions = (extra = {}) => ({
  options: {
    options: [
      { name: "Noon", picture: "notes/img/a_o0_1.webp", make: "sun 0.9", did: "sun up to 0.9" },
      { name: "Dusk", picture: "notes/img/a_o0_2.webp", ...extra },
    ],
  },
});

test("a note that wants options takes no fix before the creator picked one", () => {
  const n = note({ wantsOptions: 2 });
  assert.match(submitFix(n, {}, "t1").why, /bun run options/);
  assert.deepEqual(applyChange(n, twoOptions(), "t2"), { ok: true });
  assert.equal(noteState(n), "check");
  assert.equal(n.done, true, "scripts that only know done leave it alone while it waits");
  assert.match(applyChange(n, { fix: {} }, "t3").why, /waits for the creator/);

  assert.deepEqual(applyChange(n, { pick: { round: "t2", picked: [2], text: "darker" } }, "t4"), {
    ok: true,
  });
  assert.equal(noteState(n), "open");
  assert.equal(n.wantsOptions, undefined);
  assert.equal(noteThread(n).at(-1).text, "Picked 2 (Dusk): darker");
  assert.deepEqual(submitFix(n, {}, "t5"), { ok: true });
});

test("keeping the option that is already in the film ends the note with its picture as the after", () => {
  const n = note({ wantsOptions: 2 });
  applyChange(n, twoOptions(), "t1");
  applyChange(n, { pick: { round: "t1", picked: [1] } }, "t2");
  assert.equal(noteState(n), "done");
  assert.equal(n.wantsOptions, undefined);
  const { what, after } = n.fixes.at(-1);
  assert.deepEqual({ what, after }, { what: "sun up to 0.9", after: "notes/img/a_o0_1.webp" });

  applyChange(n, { pick: { round: "t1", picked: [2] } }, "t3");
  assert.equal(noteState(n), "open");
  applyChange(n, { pick: { round: "t1", picked: [1] } }, "t4");
  assert.equal(noteState(n), "open", "the film may hold option 2 by now");
});

test("the first option with a wish, or together with another, is work for the AI", () => {
  for (const pick of [
    { picked: [1], text: "a bit darker" },
    { picked: [1, 2] },
    { picked: [1], drawn: [{ on: 1, pin: { x: 0.5, y: 0.5 } }] },
  ]) {
    const n = note();
    applyChange(n, twoOptions(), "t1");
    applyChange(n, { pick: { round: "t1", ...pick } }, "t2");
    assert.equal(noteState(n), "open");
  }
});

test("only the first option can be in the film, and one that is not comes back to be built", () => {
  const { options } = twoOptions().options;
  const { did: _did, ...unbuilt } = options[0];
  const send = (n, list) => applyChange(n, { options: { options: list } }, "t1").why;
  assert.match(send(note(), [options[0], options[0]]), /option 2 has a did/);
  const n = note();
  send(n, [unbuilt, options[1]]);
  applyChange(n, { pick: { round: "t1", picked: [1] } }, "t2");
  assert.equal(noteState(n), "open");
});

test("none of the options needs words, and a choice among replaced ones is refused", () => {
  const n = note();
  applyChange(n, twoOptions(), "t1");
  assert.match(applyChange(n, { pick: { round: "t1", picked: [] } }, "t2").why, /say what you want/);
  const drawn = structuredClone(n);
  applyChange(drawn, { pick: { round: "t1", picked: [], drawn: [{ on: 2, pin: { x: 0.5, y: 0.5 } }] } }, "t2");
  assert.equal(noteThread(drawn).at(-1).text, "No option picked: see what they drew or added.");
  applyChange(n, { pick: { round: "t1", picked: [], text: "warmer", wantsOptions: 3 } }, "t2");
  assert.equal(n.wantsOptions, 3);
  assert.equal(noteThread(n).at(-1).text, "None of these: warmer");
  applyChange(n, twoOptions(), "t3");
  for (const [pick, why] of [
    [{ round: "t1", picked: [1] }, /new options/],
    [{ round: "t3", picked: [3] }, /from 1 to 2/],
    [{ round: "t3", picked: [1, 1] }, /once/],
  ])
    assert.match(applyChange(n, { pick }, "t4").why, why);
  assert.equal(noteState(n), "check");
});

test("options without a name, none at all or against nothing are refused, and leave the note as it was", () => {
  const n = note({ wantsOptions: 2 });
  assert.match(applyChange(n, twoOptions({ name: " " }), "t1").why, /option 2 needs its name/);
  assert.match(applyChange(n, { options: { options: [] } }, "t1").why, /1 to 20/);
  assert.match(applyChange(n, twoOptions({ breaks: true }), "t1").why, /name what in against/);
  assert.deepEqual(n, note({ wantsOptions: 2 }));
});

test("one way out of a collision needs no picture, and a kept one ends the note", () => {
  const n = note();
  const options = [{ name: "Lighter", did: "sun 4", breaks: true }];
  applyChange(n, { options: { text: " one or the other ", against: ["dark1"], options } }, "t1");
  assert.deepEqual(n.rounds, [{ at: "t1", text: "one or the other", against: ["dark1"], options }]);
  applyChange(n, { pick: { round: "t1", picked: [1] } }, "t2");
  assert.equal(noteState(n), "done");
});

test("a fix that waited for a score, from when there were scores, is done", () => {
  const fixes = [{ what: "moved it", at: "t1", rating: 8 }];
  assert.equal(noteState(note({ state: "check", done: true, fixes })), "done");
});

test("a note the creator closed takes no answer from the AI until they reopen it", () => {
  const n = note({ done: true, fixes: [{ what: "slam 0.3 s earlier", at: "t0" }] });
  const r = applyChange(n, { fix: {} }, "t1");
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
  assert.equal(submitFix(n, {}, "t4").ok, true);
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
      { cam: { p: [0, 1, 2], l: [0, 1, 0], fov: 8.6, roll: 1.5 } },
      "t1",
    ),
    { ok: true },
  );
  assert.deepEqual(n.fixes[0].cam, { p: [0, 1, 2], l: [0, 1, 0], fov: 8.6, roll: 1.5 });

  const outOfRange = note({ id: "b" });
  submitFix(
    outOfRange,
    { cam: { p: [0, 1, 2], l: [0, 1, 0], fov: 0.05, roll: 3.5 } },
    "t1",
  );
  assert.deepEqual(outOfRange.fixes[0].cam, { p: [0, 1, 2], l: [0, 1, 0] });
});
