import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { type Entry, run as findRun } from "../find";
import { assetFromEntry, assetKey } from "../semantic/catalog";
import { evaluateSearch, parseEvalCases, retrievalMetrics } from "../semantic/evaluate";
import { hash } from "../semantic/model";
import { openIndex } from "../semantic/store";

test("retrievalMetrics and parseEvalCases enforce unique ranked hits and nonempty judgments", () => {
  const m = retrievalMetrics(["wrong", "right", "right", "other"], ["right", "missing"]);
  expect([m.hit1, m.hit5, m.recall10, m.mrr10]).toEqual([0, 1, 0.5, 0.5]);
  expect(m.ndcg10).toBeCloseTo(1 / Math.log2(3) / (1 + 1 / Math.log2(3)), 8);

  const row = { id: "rain", query: "water", language: "en", relevant: ["rain"] };
  expect(parseEvalCases({ labelMethod: "labels", cases: [row] }).cases).toHaveLength(1);
  expect(() => parseEvalCases({ labelMethod: "labels", cases: [row, row] })).toThrow(/duplicate/i);
  expect(() => parseEvalCases({ labelMethod: "labels", cases: [{ ...row, relevant: [] }] })).toThrow(/relevant/i);
  expect(() => parseEvalCases({ cases: [row] })).toThrow(/labelMethod/);
});

test("cached evaluateSearch matches offline hybrid ranking and shared mocap fight exclusions with find", async () => {
  const folder = mkdtempSync(join(tmpdir(), "semantic-eval-"));
  const file = join(folder, "index.sqlite");
  const index = openIndex(file);
  const entries: Entry[] = [
    { kind: "sfx", src: "fixture", id: "rain", title: "Rain", about: "rain", cat: "weather" },
    { kind: "sfx", src: "fixture", id: "wind", title: "Wind", about: "wind", cat: "weather" },
    { kind: "mocap", id: "mixamo/SwordAttack", title: "Sword attack", about: "sword attack", cat: "stand", src: "mixamo" },
    { kind: "mocap", id: "mixamo/Walk", title: "Walk", about: "walking", cat: "stand", src: "mixamo" },
  ];
  const vector = Array.from({ length: 768 }, (_, i) => (i ? 0 : 1));
  try {
    for (const entry of [entries[0]!, entries[2]!, entries[3]!]) {
      const asset = assetFromEntry(entry);
      index.stage(asset, "fixture", [{ from: 0, to: 0 }]);
      index.complete(index.pending(asset.key)[0]!, { vector, usage: {} });
    }
    index.put("?query", hash("task: search result | query: tiếng mưa"), { vector, usage: {} });
    index.put("?query", hash("task: search result | query: sword attack"), { vector, usage: {} });

    const report = await evaluateSearch(
      index,
      entries,
      parseEvalCases({
        labelMethod: "Fixture",
        cases: [
          { id: "cached", query: "tiếng mưa", language: "vi", kind: "sfx", source: "fixture", relevant: [assetKey(entries[0]!)] },
          { id: "uncached", query: "wind", language: "en", relevant: [assetKey(entries[1]!)] },
          { id: "deleted", query: "gone", language: "en", relevant: ["deleted"] },
          { id: "walk", query: "sword attack", language: "en", kind: "mocap", relevant: [assetKey(entries[3]!)] },
        ],
      }),
    );
    expect(report.apiRequests).toBe(0);
    expect(report.rows[0]!.top.hybrid).toEqual([assetKey(entries[0]!)]);
    expect(report.rows[1]!.missingEmbeddings).toEqual([assetKey(entries[1]!)]);
    expect(report.rows[2]!.missingCatalog).toEqual(["deleted"]);

    const actual = JSON.parse(
      await findRun(
        ["--semantic", "--json", "--db", file, "--kind", "mocap", "sword attack"],
        entries,
        undefined,
        undefined,
        favoriteLists(join(folder, "favorites")),
      ),
    );
    expect(report.rows[3]!.top.hybrid).toEqual(actual.results.map((r: { key: string }) => r.key));
    expect(report.rows[3]!.top.hybrid).toEqual([assetKey(entries[3]!)]);
  } finally {
    index.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
