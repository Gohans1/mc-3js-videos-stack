import { expect, test } from "bun:test";

import { EXPRESSIONS, listToonExpressions, resolveFace } from "mc-actor/toon-face";

test("catalog lists every stock expression with metadata and extras matching resolveFace", () => {
  const entries = listToonExpressions();
  expect(entries.map(({ name }) => name).sort()).toEqual(Object.keys(EXPRESSIONS).sort());
  for (const entry of entries) {
    expect(entry.description.trim()).not.toBe("");
    expect(entry.aliases.length).toBeGreaterThan(0);
    const expected = Object.entries(resolveFace(entry.name).extras)
      .filter(([, v]) => typeof v === "number" && v > 0)
      .map(([k]) => k)
      .sort();
    expect([...entry.extras].sort(), entry.name).toEqual(expected);
  }
});

test("search normalizes aliases and composes group filters with keywords", () => {
  const results = listToonExpressions({ query: "  HOLD-BREATH! " });
  expect(results[0]).toMatchObject({ name: "holding-breath", group: "pain" });
  expect(resolveFace(results[0]!.name).mouth.open).toBe(0);
  expect(listToonExpressions({ group: "anger", query: "mad" })[0]?.name).toBe("angry");
  expect(listToonExpressions({ group: "joy", query: "mad" })).toEqual([]);
});
