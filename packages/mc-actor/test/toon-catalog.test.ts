import { expect, test } from "bun:test";
import { EXPRESSIONS, listToonExpressions, resolveFace } from "mc-actor/toon-face";
import { FaceTimeline, toonFaceAt } from "mc-actor/toon-timeline";

test("every stock expression is discoverable by its name and has a description and aliases", () => {
  const entries = listToonExpressions();
  expect(entries.map(({ name }) => name).sort()).toEqual(Object.keys(EXPRESSIONS).sort());
  for (const entry of entries) {
    expect(entry.description.trim()).not.toBe("");
    expect(entry.aliases.every((alias) => alias.trim().length > 0)).toBe(true);
    expect(entry.aliases.length).toBeGreaterThan(0);
    expect(listToonExpressions({ query: entry.name })[0]).toEqual(entry);
  }
});

test("alias search handles case and punctuation and returns an expression the renderer can use", () => {
  const results = listToonExpressions({ query: "  HOLD-BREATH! " });
  expect(results[0]).toMatchObject({ name: "holding-breath", group: "pain" });
  expect(resolveFace(results[0]!.name).mouth.open).toBe(0);
});

test("a group filter composes with both exact aliases and descriptive keywords", () => {
  expect(listToonExpressions({ group: "anger", query: "mad" })[0]?.name).toBe("angry");
  expect(listToonExpressions({ group: "joy", query: "mad" })).toEqual([]);
  const hits = listToonExpressions({ group: "pain", query: "cheeks sealed" });
  expect(hits.map(({ name }) => name)).toEqual(["holding-breath"]);
});

test.each([
  ["appraising a bite", "joy", "tasting"],
  ["sour face", "anger", "scowl"],
  ["recoiling in horror", "fear", "horrified"],
  ["passed out", "pain", "unconscious"],
  ["coming to", "pain", "dazed"],
] as const)("finds %s as a stock face that can be keyed on a new film", (query, group, preset) => {
  const [result] = listToonExpressions({ group, query });
  expect(result?.name).toBe(preset);

  const { lead } = FaceTimeline.parse({
    lead: [{ t: 0, face: "neutral" }, { t: 1, face: result?.name, blend: 0.5 }],
  });
  expect(toonFaceAt(lead, 1)).toEqual(resolveFace("neutral"));
  expect(toonFaceAt(lead, 1.5)).toEqual(resolveFace(preset));
});

test("catalog entries expose attached comic extras including from:-inherited marks in parity with resolveFace", () => {
  const deadpan = listToonExpressions({ query: "deadpan" })[0];
  expect(deadpan?.name).toBe("deadpan");
  expect(deadpan?.extras).toEqual(["sweat"]);
  expect(deadpan?.description.toLowerCase()).toContain("sweat");

  const baffled = listToonExpressions({ query: "baffled" })[0];
  expect(baffled?.name).toBe("baffled");
  expect([...(baffled?.extras ?? [])].sort()).toEqual(["question", "sweat"]);

  const neutral = listToonExpressions({ query: "neutral" })[0];
  expect(neutral?.extras).toEqual([]);

  for (const entry of listToonExpressions()) {
    const expected = Object.entries(resolveFace(entry.name).extras)
      .filter(([, v]) => typeof v === "number" && v > 0)
      .map(([k]) => k)
      .sort();
    expect([...entry.extras].sort(), entry.name).toEqual(expected);
  }
});
