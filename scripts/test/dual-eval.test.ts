import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { evaluateDualCase, readCheckpoint, validateContinuation } from "../evals/find/dual";
import type { Entry } from "../find";
import { assetKey } from "../semantic/catalog";

test("dual evaluation measures branches, keeps entry-owned words, and folds sound families", async () => {
  const mc: Entry = { kind: "mc", src: "minecraft", id: "stone", title: "Stone step", cat: "blocks", about: "" };
  const of: Entry = {
    kind: "sfx",
    src: "openfilm",
    id: "footstep",
    title: "Footsteps",
    cat: "foley",
    about: "",
    data: { upstreamId: "audio/step" },
  };
  const r = await evaluateDualCase(
    { id: "step", query: "stone", language: "en", kind: "sound", group: "mc", relevant: [assetKey(mc)] },
    [mc, of],
    async () => ({ hits: [{ entry: of, score: 0.8 }], categories: ["sound"], notes: [] }),
  );
  expect(r.keywordUnchanged).toBe(true);
  expect([r.keyword.hit1, r.semantic.hit1, r.unionHit, r.newCandidates]).toEqual([1, 0, true, 1]);

  const family: Entry[] = [
    { id: "door-1", kind: "sfx", cat: "foley", title: "Door slam", about: "", data: { family: "door", variant: 1 } },
    { id: "door-2", kind: "sfx", cat: "foley", title: "Door slam", about: "", data: { family: "door", variant: 2 } },
  ];
  const folded = await evaluateDualCase(
    { id: "door", query: "door slam", kind: "sfx", language: "en", group: "fixture", relevant: [assetKey(family[0]!)] },
    family,
    async () => ({ hits: [], categories: [], notes: [] }),
  );
  expect(folded.top.keyword).toEqual([assetKey(family[0]!)]);
});

test("checkpoint recovery repairs interrupted tails and validates corpus continuations", () => {
  const folder = mkdtempSync(join(tmpdir(), "dual-checkpoint-")),
    file = join(folder, "rows.jsonl");
  const header = JSON.stringify({ fingerprint: "catalog" });
  const row = JSON.stringify({ id: "done", query: "tiếng mưa" });
  try {
    writeFileSync(file, `${header}\n${row}\n{"id":"interrupted`);
    expect(readCheckpoint(file, "catalog")).toEqual([{ id: "done", query: "tiếng mưa" }]);
    expect(readFileSync(file, "utf8")).toBe(`${header}\n${row}\n`);
    expect(() => readCheckpoint(file, "other-catalog")).toThrow(/changed/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  expect(validateContinuation({ complete: false, fingerprint: "same" }, "same")).toBeUndefined();
  expect(() => validateContinuation({ complete: true, fingerprint: "same" }, "same")).toThrow(/complete|existing/i);
  expect(() => validateContinuation({ complete: false, fingerprint: "old" }, "same")).toThrow(/changed|different/i);
});
