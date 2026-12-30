import assert from "node:assert/strict";
import { test } from "node:test";

import { waitForNotes } from "../src/notes-wait.mjs";

const note = (id, extra = {}) => ({ id, t: 1, time: "0:01.000", shot: 1, text: id, ...extra });

const clock = (reads) => {
  let now = 0;
  let turn = 0;
  return {
    read: () => reads[Math.min(turn, reads.length - 1)],
    sleep: async (ms) => {
      now += ms;
      turn++;
    },
    now: () => now,
  };
};

test("the wait ends with the note the creator wrote meanwhile, not the ones already there", async () => {
  const old = note("old");
  const time = clock([[old], [old], [old, note("fresh")]]);

  const found = await waitForNotes(time.read, { minutes: 1, ...time });

  assert.deepEqual(
    found.map((n) => n.id),
    ["fresh"],
  );
  assert.equal(time.now(), 4000);
});

test("options the creator picked from come back as a note to answer", async () => {
  const waiting = note("a", { state: "check", done: true, rounds: [{ at: "t1", options: [] }] });
  const picked = note("a", { state: "open", rounds: [{ at: "t1", options: [], picked: [1] }] });
  const time = clock([[waiting], [picked]]);

  const found = await waitForNotes(time.read, { minutes: 1, ...time });

  assert.deepEqual(
    found.map((n) => n.id),
    ["a"],
  );
});

test("a first option that was kept ends the wait, a note done another way does not", async () => {
  const waiting = note("a", { state: "check", done: true, rounds: [{ at: "t1", options: [] }] });
  const kept = note("a", {
    state: "done",
    done: true,
    rounds: [{ at: "t1", options: [], picked: [1], answeredAt: "t2" }],
  });
  const other = note("b", { state: "done", done: true });
  const time = clock([[waiting, note("b")], [waiting, other], [kept, other]]);

  const found = await waitForNotes(time.read, { minutes: 1, ...time });

  assert.deepEqual(
    found.map((n) => n.id),
    ["a"],
  );
});

test("the wait gives up empty-handed at its limit, and reference cues never end it", async () => {
  const time = clock([[note("old")], [note("old"), note("ref", { purpose: "reference" })]]);

  const found = await waitForNotes(time.read, { minutes: 1, ...time });

  assert.deepEqual(found, []);
  assert.equal(time.now(), 60_000);
});
