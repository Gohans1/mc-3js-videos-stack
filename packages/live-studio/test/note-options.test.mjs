import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { MC } from "../../../scripts/test/mc.ts";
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
const list = (dir, ...args) => spawnSync(MC, ["notes", ...args], { cwd: dir, encoding: "utf8" });
const answer = (dir, ...args) => spawnSync(MC, ["note", ...args], { cwd: dir, encoding: "utf8" });

test("a note that wants options says so wherever the AI reads it, and gives the pick back with how it was made", () => {
  const dir = film({ id: "a", t: 10, time: "0:10.000", shot: 2, text: "warmer light", wantsOptions: 5, at: "2026-11-01" });
  assert.match(list(dir).stdout, /wants 5 pictures to choose from/);
  assert.match(answer(dir, "claim", "a").stdout, /exactly 5 pictures.*bun run options a/);
  assert.match(answer(dir, "done", "a", "--no-after", "x").stderr, /bun run options/);

  const data = `data:image/png;base64,${PNG_1X1.toString("base64")}`;
  const notes = createNotes(dir);
  const options = [
    { name: "Noon", data, did: "KEY 5200 K" },
    { name: "Dusk", data, make: "KEY 3200 K" },
  ];
  assert.equal(notes.change("a", { options: { options } }).ok, true);
  assert.deepEqual(readFileSync(join(dir, "notes/img/a_o0_2.png")), PNG_1X1);
  assert.match(list(dir).stdout, /1 waiting for the creator/);

  const round = JSON.parse(readFileSync(join(dir, "notes/notes.jsonl"), "utf8")).rounds[0].at;
  assert.equal(notes.change("a", { pick: { round, picked: [2] } }).ok, true);
  const detail = list(dir, "a", "--no-lessons").stdout;
  assert.match(detail, /PICKED 2 Dusk: .*a_o0_2\.png · made with: KEY 3200 K/);
  assert.match(detail, /creator answered at \S+: Picked 2 \(Dusk\)/);
  assert.match(detail, /may still hold option 1/);
});

test("a pick that asks for more of itself stays in sight of the AI through the rounds that follow", () => {
  const dir = film({ id: "a", t: 10, time: "0:10.000", shot: 2, text: "where is he", wantsOptions: 2, at: "2026-11-01" });
  const data = `data:image/png;base64,${PNG_1X1.toString("base64")}`;
  const notes = createNotes(dir);
  const send = (...names) => notes.change("a", { options: { options: names.map((name) => ({ name, data, make: `make ${name}` })) } });
  const newest = () => JSON.parse(readFileSync(join(dir, "notes/notes.jsonl"), "utf8")).rounds.at(-1).at;

  assert.equal(send("Forest", "Road").ok, true);
  assert.equal(notes.change("a", { pick: { round: newest(), picked: [2], text: "10 camera angles of it", wantsOptions: 10 } }).ok, true);
  assert.match(list(dir, "a", "--no-lessons").stdout, /WANTS OPTIONS: exactly 10 pictures.*from what the creator PICKED last/);

  assert.equal(send("Low", "High").ok, true);
  const detail = list(dir, "a", "--no-lessons").stdout;
  assert.match(detail, /round 1: PICKED 2 Road: .*a_o0_2\.png · made with: make Road/);
  assert.doesNotMatch(detail, /Forest/);
  assert.match(detail, /options you sent, round 2:\s+1 Low/);
});
