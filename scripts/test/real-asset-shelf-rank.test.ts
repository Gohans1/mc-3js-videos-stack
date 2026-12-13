import { describe, expect, test } from "bun:test";

import { rankShelf, type ShelfEntry } from "../real-asset/shelf";

const entry = (id: string, name: string, more: Partial<ShelfEntry> = {}): ShelfEntry => ({
  id,
  name,
  type: "model",
  categories: [],
  tags: [],
  license: "CC0 1.0",
  url: `https://example.com/${id}`,
  files: [],
  MB: 1,
  ...more,
});
const ids = (entries: ShelfEntry[], hits: { index: number }[]) =>
  hits.map((h) => entries[h.index]!.id);

describe("rankShelf by words alone", () => {
  test("a name match ranks above a tag match and rows without any query word are left out", () => {
    const shelf = [
      entry("a:tagged", "Barrel", { tags: ["rock"] }),
      entry("a:named", "Mossy Rock"),
      entry("a:other", "Table"),
    ];
    const hits = rankShelf(shelf, "rock");
    expect(ids(shelf, hits)).toEqual(["a:named", "a:tagged"]);
    expect(hits.map((h) => h.match)).toEqual(["words", "words"]);
  });

  test("a held pose sorts after an equal motion unless the query asks for a pose", () => {
    const pose = { pose: true } as ShelfEntry["facts"];
    const shelf = [
      entry("m:pose", "Sitting", { type: "motion", facts: pose }),
      entry("m:clip", "Sitting", { type: "motion" }),
    ];
    expect(ids(shelf, rankShelf(shelf, "sitting"))).toEqual(["m:clip", "m:pose"]);
    expect(ids(shelf, rankShelf(shelf, "sitting pose"))[0]).toBe("m:pose");
  });

  test("an empty query lists the whole shelf with held poses last", () => {
    const shelf = [
      entry("m:pose", "Sitting", { type: "motion", facts: { pose: true } as ShelfEntry["facts"] }),
      entry("a:rock", "Rock"),
    ];
    expect(ids(shelf, rankShelf(shelf, ""))).toEqual(["a:rock", "m:pose"]);
  });
});

describe("rankShelf with meaning scores", () => {
  const shelf = [
    entry("a:sofa", "Sofa"),
    entry("a:couch-cover", "Couch Cover", { tags: ["fabric"] }),
    entry("a:couch-table", "Couch Table"),
    entry("a:tree", "Tree"),
  ];
  const scores = Float32Array.from([0.5, 0.2, 0.4, 0.1]);

  test("a row close in meaning joins the results labelled meaning; rows under the floor do not", () => {
    const hits = rankShelf(shelf, "couch", { scores, floor: 0.3 });
    expect(hits.find((h) => shelf[h.index]!.id === "a:sofa")?.match).toBe("meaning");
    expect(ids(shelf, hits)).not.toContain("a:tree");
  });

  test("of two equal word matches the one also close in meaning ranks first, both labelled words", () => {
    const hits = rankShelf(shelf, "couch", { scores, floor: 0.3 });
    const worded = hits.filter((h) => h.match === "words");
    expect(ids(shelf, worded)).toEqual(["a:couch-table", "a:couch-cover"]);
  });

  test("every word match is kept once however long the list", () => {
    const many = Array.from({ length: 150 }, (_, i) => entry(`a:rock${i}`, `Rock ${i}`));
    const scores = Float32Array.from(many, (_, i) => i / 150);
    const hits = rankShelf(many, "rock", { scores, floor: 0.3 });
    expect(hits.map((h) => h.index).sort((a, b) => a - b)).toEqual([...many.keys()]);
  });
});
