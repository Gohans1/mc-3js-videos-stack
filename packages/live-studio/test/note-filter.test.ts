import { expect, test } from "bun:test";

import {
  matchesNoteMetadata,
  matchesOverlayStatus,
  noteMatchesOverlayVideo,
  noteTimelineColor,
} from "../app/notes/note-filter";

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

test("an Always and a Rule are not open work, yet stay in the whole list under their own purpose", () => {
  for (const purpose of ["always", "rule"] as const) {
    const note = { purpose, state: "open" as const };
    expect(matchesOverlayStatus(note, "open")).toBe(false);
    expect(matchesOverlayStatus(note, "all")).toBe(true);
    expect(matchesNoteMetadata(note, { purpose: "feedback" })).toBe(false);
    expect(matchesNoteMetadata(note, { purpose })).toBe(true);
    expect(noteMatchesOverlayVideo(note)).toBe(purpose === "always");
  }
});
