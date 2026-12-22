import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));

const writeTone = (file, peak) => {
  const samples = 800;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(32767 * 10 ** (peak / 20)), 44 + i * 2);
  writeFileSync(file, buf);
};

test("a large gain is flagged only when it lifts the file's own peak past full scale", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-check-gain-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeTone(join(dir, "sound/sfx/breath.wav"), -30);
  writeTone(join(dir, "sound/sfx/chew.wav"), -6);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      tracks: [{ id: "t1", name: "Loud", gain: 8 }],
      beds: [],
      sfx: [
        { name: "breath", at: 1, gain: 20 },
        { name: "chew", at: 2, gain: 20 },
        { name: "breath", at: 3, gain: 24, track: "t1" },
      ],
    }),
  );

  const run = spawnSync("bun", [CHECK, "--json"], { cwd: dir, encoding: "utf8", timeout: 30000 });
  const flagged = JSON.parse(run.stdout).warnings.filter((w) => w.includes("full scale"));
  assert.deepEqual(
    flagged.map((w) => w.split(" gain ")[0]),
    ['⚠ sfx[1] "chew"', '⚠ sfx[2] "breath"'],
  );
});
