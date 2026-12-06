import { expect, test } from "bun:test";

import { uppercaseBeatSelection } from "./highlights";
import { scriptText } from "./model";
import { DeskError, openDesk } from "./store";

test("uppercasing a selection keeps review colors on the same text when characters expand", () => {
  expect(
    uppercaseBeatSelection("a ß café z", 2, 8, [
      { start: 2, end: 3, color: "red" },
      { start: 4, end: 8, color: "green" },
    ]),
  ).toEqual({
    text: "a SS CAFÉ z",
    end: 9,
    highlights: [
      { start: 2, end: 4, color: "red" },
      { start: 5, end: 9, color: "green" },
    ],
  });
});

test("an edit can save review colors with the new text in one revision", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Old words");
  const beatId = script.beats[0].id;
  const highlights = [{ start: 4, end: 9, color: "yellow" as const }];
  const edited = desk.change(script.id, { type: "edit", beatId, text: "New words", highlights });
  expect(edited.revision).toBe(script.revision + 1);
  expect(edited.beats[0]).toMatchObject({
    text: "New words",
    highlights,
    originalText: "Old words",
  });
  expect(() =>
    desk.change(script.id, {
      type: "edit",
      beatId,
      text: "Unchanged on error",
      highlights: [{ start: 0, end: 300, color: "red" }],
    }),
  ).toThrow(DeskError);
  expect(desk.get(script.id)).toEqual(edited);
  const cleared = desk.change(script.id, {
    type: "edit",
    beatId,
    text: "New words",
    highlights: [],
  });
  expect(cleared.beats[0].highlights).toBeUndefined();
});

test("the original text survives removing the imported original draft", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Original wording");
  const beatId = script.beats[0].id;
  desk.change(script.id, { type: "edit", beatId, text: "New wording" });
  const changed = desk.change(script.id, {
    type: "remove",
    target: { kind: "draft", id: script.drafts[0].id },
  });
  expect(changed.beats[0].originalText).toBe("Original wording");
  const added = desk.change(script.id, {
    type: "add",
    text: "Added beat",
    highlights: [{ start: 0, end: 5, color: "green" }],
  });
  expect(added.beats[1]).toMatchObject({
    originalText: "Added beat",
    highlights: [{ start: 0, end: 5, color: "green" }],
  });
});

test("beat colors replace overlaps, follow unchanged text through edits and clear per beat", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Review", "First middle last\n\nSecond beat");
  const [beat, other] = script.beats;
  const paint = (beatId: string, start: number, end: number, color: "green" | "yellow" | "red") =>
    desk.change(script.id, { type: "highlight", beatId, start, end, color });

  paint(beat.id, 0, 17, "green");
  const painted = paint(beat.id, 6, 12, "yellow");
  expect(painted.beats[0].highlights).toEqual([
    { start: 0, end: 6, color: "green" },
    { start: 6, end: 12, color: "yellow" },
    { start: 12, end: 17, color: "green" },
  ]);
  expect(() => paint(beat.id, 0, 18, "red")).toThrow(DeskError);
  paint(other.id, 0, 6, "red");
  const saved = desk.change(script.id, { type: "snapshot", name: "Before edits" });

  const edited = desk.change(script.id, { type: "edit", beatId: beat.id, text: "New middle end" });
  expect(edited.beats[0].highlights).toContainEqual({ start: 4, end: 10, color: "yellow" });
  const cleared = desk.change(script.id, { type: "clearHighlights", beatId: beat.id });
  expect(cleared.beats[0].highlights).toBeUndefined();
  expect(cleared.beats[1].highlights).toEqual([{ start: 0, end: 6, color: "red" }]);
  expect(desk.restore(script.id, saved.snapshots[0].id).beats[0].highlights).toEqual(
    painted.beats[0].highlights,
  );
  expect(scriptText(cleared)).toBe("New middle end\n\nSecond beat");
});

test("a saved version preserves wording, draft provenance and notes after further edits", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Opening\n\nEnding");
  const [opening, ending] = script.beats;
  let current = desk.change(script.id, {
    type: "draft",
    name: "Take 4",
    segments: [{ beatId: ending.id, text: "A new ending" }],
  });
  current = desk.change(script.id, {
    type: "use",
    beatId: ending.id,
    draftId: current.drafts[1].id,
  });
  current = desk.change(script.id, {
    type: "note",
    beatId: ending.id,
    excerpt: "new ending",
    text: "Keep the turn",
  });
  current = desk.change(script.id, { type: "snapshot", name: "Before recording" });
  desk.change(script.id, { type: "edit", beatId: ending.id, text: "Rewritten" });

  const copy = desk.restore(script.id, current.snapshots[0].id);
  expect(copy.id).not.toBe(script.id);
  expect(copy.beats).toEqual(current.beats);
  expect(copy.drafts[1].name).toBe("Take 4");
  expect(copy.notes[0]).toMatchObject({ beatId: ending.id, excerpt: "new ending" });
  expect(desk.get(script.id).beats.map((beat) => beat.text)).toEqual([opening.text, "Rewritten"]);
});

test("an agent proposal awaits review and cannot overwrite a newer edit", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Original");
  const [beat] = script.beats;
  let current = desk.change(script.id, {
    type: "propose",
    beatId: beat.id,
    baseText: beat.text,
    text: "Proposed",
  });
  expect(current.beats[0].text).toBe("Original");
  desk.change(script.id, { type: "edit", beatId: beat.id, text: "Human edit" });
  expect(() =>
    desk.change(script.id, {
      type: "review",
      proposalId: current.proposals[0].id,
      accept: true,
    }),
  ).toThrow();
  current = desk.change(script.id, {
    type: "propose",
    beatId: beat.id,
    baseText: "Human edit",
    text: "Shorter",
  });
  current = desk.change(script.id, {
    type: "review",
    proposalId: current.proposals[1].id,
    accept: true,
  });
  expect(current.beats[0].text).toBe("Shorter");
  expect(current.proposals[1].status).toBe("accepted");
});

test("deleting a beat removes its live references and keeps saved snapshots", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Opening\n\nEnding");
  const [opening, ending] = script.beats;
  for (const beat of script.beats) {
    desk.change(script.id, { type: "note", beatId: beat.id, text: beat.text });
    desk.change(script.id, {
      type: "propose",
      beatId: beat.id,
      baseText: beat.text,
      text: "New text",
    });
  }
  const saved = desk.change(script.id, { type: "snapshot", name: "Saved before deleting" });
  const result = desk.change(
    script.id,
    { type: "remove", target: { kind: "beat", id: opening.id } },
    saved.revision,
  );
  expect(result.beats.map((beat) => beat.id)).toEqual([ending.id]);
  expect(result.drafts[0].segments).toEqual({ [ending.id]: ending.text });
  expect(result.notes.map((note) => note.beatId)).toEqual([ending.id]);
  expect(result.proposals.map((proposal) => proposal.beatId)).toEqual([ending.id]);
  expect(result.snapshots[0]).toEqual(saved.snapshots[0]);
  expect(desk.restore(script.id, saved.snapshots[0].id).beats).toEqual(script.beats);
  expect(
    desk.change(script.id, { type: "remove", target: { kind: "beat", id: ending.id } }).beats,
  ).toEqual([]);
});

test("deleting a variant or draft keeps adopted words and unrelated variants", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Opening\n\nEnding");
  const [opening, ending] = script.beats;
  const drafted = desk.change(script.id, {
    type: "draft",
    name: "Take 2",
    segments: [{ beatId: opening.id, text: "New opening" }],
  });
  const draftId = drafted.drafts[1].id;
  desk.change(script.id, { type: "use", beatId: opening.id, draftId });

  const variantRemoved = desk.change(script.id, {
    type: "remove",
    target: { kind: "variant", beatId: opening.id, draftId },
  });
  expect(variantRemoved.beats[0].text).toBe("New opening");
  expect(variantRemoved.beats[0].sourceId).toBeUndefined();
  expect(variantRemoved.drafts[1].segments).toEqual({});
  expect(variantRemoved.drafts[0]).toEqual(script.drafts[0]);

  const draftRemoved = desk.change(script.id, {
    type: "remove",
    target: { kind: "draft", id: script.drafts[0].id },
  });
  expect(draftRemoved.beats[1]).toEqual({
    id: ending.id,
    text: ending.text,
    originalText: ending.text,
  });
  expect(draftRemoved.drafts.map((draft) => draft.id)).toEqual([draftId]);
});

test("notes, decided proposals and saved snapshots can each be removed independently", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Test", "Opening");
  const [beat] = script.beats;
  desk.change(script.id, { type: "note", beatId: beat.id, text: "Check the opening" });
  const proposed = desk.change(script.id, {
    type: "propose",
    beatId: beat.id,
    baseText: beat.text,
    text: "Revised opening",
  });
  const proposal = proposed.proposals[0];
  desk.change(script.id, { type: "review", proposalId: proposal.id, accept: true });
  const saved = desk.change(script.id, { type: "snapshot", name: "First version" });

  const noteRemoved = desk.change(script.id, {
    type: "remove",
    target: { kind: "note", id: saved.notes[0].id },
  });
  expect(noteRemoved.notes).toEqual([]);
  expect(noteRemoved.snapshots[0].notes).toEqual(saved.notes);
  const proposalRemoved = desk.change(script.id, {
    type: "remove",
    target: { kind: "proposal", id: proposal.id },
  });
  expect(proposalRemoved.proposals).toEqual([]);
  expect(proposalRemoved.beats[0].text).toBe("Revised opening");
  const snapshotRemoved = desk.change(script.id, {
    type: "remove",
    target: { kind: "snapshot", id: saved.snapshots[0].id },
  });
  expect(snapshotRemoved.snapshots).toEqual([]);
  expect(snapshotRemoved.beats).toEqual(saved.beats);
});

test("deleting a script checks its revision and leaves other scripts alone", () => {
  using desk = openDesk(":memory:");
  const script = desk.create("Delete me", "Opening");
  const other = desk.create("Keep me", "Other material");
  const updated = desk.change(script.id, { type: "add", text: "Recently added" });
  expect(() => desk.removeScript(script.id, script.revision)).toThrow(DeskError);
  expect(desk.get(script.id)).toEqual(updated);

  desk.removeScript(script.id, updated.revision);
  expect(desk.list().map((entry) => entry.id)).toEqual([other.id]);
  expect(() => desk.get(script.id)).toThrow(DeskError);
  expect(desk.get(other.id)).toEqual(other);
});
