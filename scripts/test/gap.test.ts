import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gap } from "../gap";

test("gap logs, appends without trailing newline, and lists commands newest-first", () => {
  const dir = mkdtempSync(join(tmpdir(), "gap-"));
  const file = join(dir, "gaps.jsonl");
  try {
    expect(gap([], file)).toMatch(/^no gaps yet/);
    const noted = gap(
      ["zoom into a region", "--did", "ffmpeg crop", "--cmd", "render"],
      file,
      "sealed-room",
    );
    expect(noted).toMatch(/^noted: 1 gap so far, 1 about render/);
    writeFileSync(file, readFileSync(file, "utf8").trimEnd());
    gap(["sound by loudness", "--did", "read PEAKS.json", "--cmd", "find"], file);
    gap(["zoom on a hand", "--did", "ffmpeg crop again", "--cmd", "render"], file);

    const out = gap([], file);
    expect(out).toMatch(/^3 gaps, by the command they were missing from:\nrender 2:\n  zoom on a hand/);
    expect(out).toMatch(/find 1:\n  sound by loudness \(did: read PEAKS\.json/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("gap rejects malformed logs without corrupting existing records", () => {
  const dir = mkdtempSync(join(tmpdir(), "gap-bad-"));
  const file = join(dir, "gaps.jsonl");
  try {
    for (const text of ['{"at":', '{"need":"missing fields"}', "null"]) {
      writeFileSync(file, text);
      expect(() => gap(["new need", "--did", "done"], file)).toThrow(/line 1/);
      expect(readFileSync(file, "utf8")).toBe(text);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
