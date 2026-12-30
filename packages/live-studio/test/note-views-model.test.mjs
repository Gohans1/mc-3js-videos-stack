import { describe, test } from "bun:test";
import assert from "node:assert/strict";

import {
  boardTransition,
  buildTimelineLanes,
  combineFilteredNotes,
  countSemanticNotes,
  getNoteInlineCue,
  latestNoteActivityMs,
  packTimelineRows,
  summarizeNoteThread,
} from "../app/notes/note-views-model.ts";

const makePlaced = (id, t, shot, extra = {}) => ({
  n: { id, t, shot, text: `Note ${id}`, at: "2026-11-10T10:00:00.000Z", ...extra },
  t,
  span: null,
  words: `Note ${id}`,
});

describe("note-views-model", () => {
  test("boardTransition enforces note-state rules strictly", () => {
    assert.equal(boardTransition("check", "done", false), null);
    assert.equal(boardTransition("check", "done", true), null);
    assert.equal(boardTransition("check", "open", false), null);
    assert.equal(boardTransition("check", "open", true), "feedback");
    assert.equal(boardTransition("done", "open", false), "reopen");
    assert.equal(boardTransition("open", "done", false), null);
    assert.equal(boardTransition("open", "check", false), null);
    assert.equal(boardTransition("done", "check", false), null);
    assert.equal(boardTransition("check", "check", false), null);
  });

  test("pictures waiting for a choice come first, and are no question though one was answered before", () => {
    const fixedAt = "2026-11-10T10:00:00.000Z";
    const choosing = makePlaced("choosing", 20, 2, {
      state: "check",
      fixes: [{ what: "Which chair?", at: fixedAt, ask: true }],
      rounds: [{ at: fixedAt, options: [{ name: "Red" }, { name: "Blue" }] }],
    });
    const ask = makePlaced("ask", 1, 1, {
      state: "check",
      fixes: [{ what: "Which?", at: fixedAt, ask: true }],
    });
    const open = makePlaced("open", 2, 1, { state: "open" });
    const items = combineFilteredNotes({ check: [ask, choosing], open: [open], done: [] });
    assert.deepEqual(
      items.map(({ n }) => n.id),
      ["choosing", "ask", "open"],
    );
    assert.deepEqual(countSemanticNotes(items), { check: 1, asking: 1, fixing: 0, open: 1, done: 0 });
    assert.equal(getNoteInlineCue(choosing.n, "check").text, "Red, Blue");
  });

  test("packTimelineRows stacks nearby notes and keeps range pills within bounds near film end", () => {
    const items = combineFilteredNotes({
      check: [],
      open: [makePlaced("a", 40, 5), makePlaced("b", 40.5, 5), makePlaced("c", 90, 5)],
      done: [],
    });
    const { lanes, duration } = buildTimelineLanes(items, 100);
    const { rows, packed } = packTimelineRows(lanes[0].items, duration, 24);
    assert.equal(rows, 2);
    assert.equal(packed[0].row, 0);
    assert.equal(packed[1].row, 1);
    assert.equal(packed[2].row, 0);

    const endPacked = packTimelineRows(
      [
        { p: makePlaced("a", 95, 1, { state: "open" }), startSec: 95, endSec: 98, isRange: true },
        { p: makePlaced("b", 97, 1, { state: "check" }), startSec: 97, endSec: 99, isRange: true },
      ],
      100,
      12,
    ).packed;
    assert.equal(endPacked[0].row, 0);
    assert.equal(endPacked[1].row, 1);
    assert.ok(endPacked[1].leftPct + endPacked[1].widthPct <= 100.01);
  });

  test("latestNoteActivityMs tracks max timestamp across fixes/asks/edits/learned and handles invalid dates", () => {
    const note = {
      at: "2026-11-10T10:00:00.000Z",
      fixes: [{ what: "Fix", at: "2026-11-10T11:00:00.000Z" }],
      asks: [{ text: "Ask", at: "2026-11-10T12:30:00.000Z" }],
      edits: [{ was: "Old", at: "2026-11-10T15:00:00.000Z" }],
    };
    assert.equal(latestNoteActivityMs(note), Date.parse("2026-11-10T15:00:00.000Z"));
    assert.equal(latestNoteActivityMs({ at: "not-a-date" }), 0);
  });

  test("summarizeNoteThread separates active fix/ask from prior history and preserves identical-timestamp entries", () => {
    const f1 = { what: "First pass", at: "2026-11-10T11:00:00.000Z" };
    const a1 = { text: "Still dark", at: "2026-11-10T12:00:00.000Z" };
    const f2 = { what: "Lowered gain", at: "2026-11-10T13:00:00.000Z" };
    const checkSummary = summarizeNoteThread(
      {
        text: "Fix",
        at: "2026-11-10T10:00:00.000Z",
        fixes: [f1, f2],
        asks: [a1],
        edits: [{ was: "Old", at: "2026-11-10T10:30:00.000Z" }],
      },
      "check",
    );
    assert.equal(checkSummary.activeFix, f2);
    assert.equal(checkSummary.prior.length, 3);

    const openWithAsk = summarizeNoteThread(
      { text: "Fix", at: "2026-11-10T10:00:00.000Z", fixes: [f1], asks: [a1] },
      "open",
    );
    assert.equal(openWithAsk.activeAsk, a1);
    assert.equal(openWithAsk.activeFix, null);

    const reopened = summarizeNoteThread(
      { text: "Fix", at: "2026-11-10T10:00:00.000Z", fixes: [f1] },
      "open",
    );
    assert.equal(reopened.activeFix, f1);
    assert.equal(reopened.prior.length, 0);

    const ts = "2026-11-10T11:00:00.000Z";
    const dup = summarizeNoteThread(
      {
        text: "Clip",
        at: "2026-11-10T10:00:00.000Z",
        fixes: [
          { what: "Fix", at: ts },
          { what: "Fix", at: ts },
        ],
      },
      "check",
    );
    assert.equal(dup.prior.length, 1);
  });
});
