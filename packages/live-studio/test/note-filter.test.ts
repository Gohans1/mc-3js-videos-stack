import { expect, test } from "bun:test";

import {
  matchesNoteMetadata,
  matchesOverlayStatus,
  noteMatchesOverlayVideo,
  noteTimelineColor,
} from "../app/notes/note-filter";
import { activeStageNotes, StageReviewClock } from "../app/notes/pinfade";

test("combines topics, purpose, and scores without filtering out legacy feedback by default", () => {
  const note = {
    purpose: "reference" as const,
    types: ["acting", "transition"] as ("acting" | "transition")[],
    rating: 8,
    fixes: [{ rating: 7 }, { rating: 9 }],
  };

  expect(
    matchesNoteMetadata(note, {
      topics: ["transition", "acting"],
      purpose: "reference",
      rating: 8,
      aiRating: 9,
    }),
  ).toBe(true);
  expect(matchesNoteMetadata(note, { purpose: "feedback" })).toBe(false);
  expect(matchesNoteMetadata(note, { topics: ["transition", "sfx"] })).toBe(false);
  expect(matchesNoteMetadata(note, { aiRating: 7 })).toBe(false);
  expect(matchesNoteMetadata({ type: "sfx" }, { topics: ["sfx"], purpose: "feedback" })).toBe(true);
  expect(matchesNoteMetadata({}, { topics: ["normal"] })).toBe(true);
  expect(noteTimelineColor(note, ["transition"])).toBe(noteTimelineColor({ type: "transition" }));
});

test("reference notes keep their source and purpose when composing dates, recorded time, and scores", () => {
  const note = {
    purpose: "reference" as const,
    compareVideo: { path: "refs/first.mp4" },
    t: 12,
    at: "2026-11-29T23:59:59.000Z",
    fixes: [{ rating: 7, review: { rating: 8 } }],
  };
  expect(
    matchesNoteMetadata(note, {
      video: "refs/first.mp4",
      near: 10,
      from: 11,
      to: 12,
      createdTo: "2026-11-29",
      reviewRating: 8,
    }),
  ).toBe(true);
  expect(matchesNoteMetadata(note, { near: 10, within: 1 })).toBe(false);
  expect(matchesNoteMetadata(note, { createdTo: "2026-11-28" })).toBe(false);
  expect(noteMatchesOverlayVideo(note, "refs/second.mp4")).toBe(false);
  expect(noteMatchesOverlayVideo(note, "refs/first.mp4")).toBe(true);
  expect(noteMatchesOverlayVideo(note)).toBe(false);
  expect(matchesOverlayStatus(note, "all")).toBe(true);
  expect(matchesOverlayStatus(note, "open")).toBe(false);
});

test("score filters include the last scored attempts after an unscored entry", () => {
  const note = { fixes: [{ rating: 7, review: { rating: 8 } }, { rating: 9 }, { ask: true }] };
  expect(matchesNoteMetadata(note, { aiRating: 9, reviewRating: 8 })).toBe(true);
  expect(matchesNoteMetadata(note, { aiRating: 7, reviewRating: 8 })).toBe(false);
});

test("the video hides review dots by default and shows both scores when enabled", () => {
  const common = { text: "", pin: { x: 0.5, y: 0.5, what: "" }, rating: 5, fixes: [{ rating: 9 }] };
  const notes = [
    { n: { ...common, id: "pin", state: "check" as const }, t: 1 },
    { n: { ...common, id: "frame", state: "check" as const, pin: null, marks: [{}] }, t: 1 },
    { n: { ...common, id: "open", state: "open" as const }, t: 1 },
  ];
  const hidden = activeStageNotes(notes, 2);
  expect(hidden.pins.map((p) => p.id)).toEqual(["open"]);
  expect(hidden.frame).toEqual([]);

  const { pins, frame } = activeStageNotes(notes, 2, 1, undefined, undefined, true);
  const scores = { text: "You 5/10 · AI 9/10", review: { initial: 5, self: 9 }, fade: 1 };
  expect(pins[0]).toMatchObject(scores);
  expect(frame[0]).toMatchObject(scores);
  expect(pins[1].fade).toBeLessThan(1);
});

test("a hovered review pin keeps its remaining fade while other pins follow playback", () => {
  const clock = new StageReviewClock();
  const note = { state: "check" as const, text: "", rating: 5, fixes: [{ rating: 9 }] };
  const notes = [
    { n: { ...note, id: "held" }, t: 1 },
    { n: { ...note, id: "other" }, t: 1 },
  ];
  const read = (t: number) => activeStageNotes(notes, t, 1, undefined, clock, true).frame;
  const before = read(2.85)[0].fade;
  clock.hold("held", 2.85, () => true);
  expect(read(6)).toEqual([
    { id: "held", text: "You 5/10 · AI 9/10", fade: before, review: { initial: 5, self: 9 } },
  ]);
  clock.release("held", 6);
  expect(read(6.08)[0].fade).toBeLessThan(before);
  expect(read(6.16)).toEqual([]);
});
