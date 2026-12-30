import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createNotes } from "../src/notes.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const film = (note) => {
  const dir = mkdtempSync(join(tmpdir(), "film-"));
  for (const part of ["notes", "src"]) mkdirSync(join(dir, part));
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(join(dir, "notes/notes.jsonl"), JSON.stringify(note) + "\n");
  return dir;
};
const run = (script, dir, args) =>
  spawnSync("bun", [join(import.meta.dirname, "..", script), ...args], { cwd: dir, encoding: "utf8" });
const list = (dir, ...args) => run("notes.mjs", dir, args);
const answer = (dir, ...args) => run("note.mjs", dir, args);

test("a note that wants options says so wherever the AI reads it, and gives the pick back with how it was made", () => {
  const dir = film({ id: "a", t: 10, time: "0:10.000", shot: 2, text: "warmer light", wantsOptions: 5, at: "2026-11-01" });
  assert.match(list(dir).stdout, /wants 5 options/);
  assert.match(answer(dir, "claim", "a").stdout, /5 pictures.*bun run options a/);
  assert.match(answer(dir, "done", "a", "--no-after", "x").stderr, /bun run options/);

  const data = `data:image/png;base64,${PNG_1X1.toString("base64")}`;
  const notes = createNotes(dir);
  const options = [
    { name: "Noon", data, did: "KEY 5200 K" },
    { name: "Dusk", data, make: "KEY 3200 K" },
  ];
  assert.equal(notes.change("a", { options: { options } }).ok, true);
  assert.deepEqual(readFileSync(join(dir, "notes/img/a_o0_2.png")), PNG_1X1);
  assert.match(list(dir).stdout, /waits for the creator's choice among 2 options/);

  const round = JSON.parse(readFileSync(join(dir, "notes/notes.jsonl"), "utf8")).rounds[0].at;
  assert.equal(notes.change("a", { pick: { round, picked: [2] } }).ok, true);
  const detail = list(dir, "a", "--no-lessons").stdout;
  assert.match(detail, /PICKED 2 Dusk: .*a_o0_2\.png · made with: KEY 3200 K/);
  assert.match(detail, /creator answered: Picked 2 \(Dusk\)/);
  assert.match(detail, /may still hold option 1/);
});
