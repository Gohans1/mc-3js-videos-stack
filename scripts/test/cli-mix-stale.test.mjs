import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { film, json, makeWav, mix, reused, SOUND } from "./mix-film.mjs";

/** Other samples under the same size and modification time. */
const silence = (dir, path) => {
  const file = join(dir, path);
  const was = statSync(file);
  const bytes = readFileSync(file);
  writeFileSync(file, bytes.fill(0, 44));
  utimesSync(file, was.atime, was.mtime);
  const now = statSync(file);
  assert.deepEqual([now.size, Math.floor(now.mtimeMs)], [was.size, Math.floor(was.mtimeMs)]);
};

test("a sound swapped for another of the same size and mtime is built again", { timeout: 300_000 }, (t) => {
  const f = film(t);
  utimesSync(join(f.dir, "sound/sfx/hit.wav"), 1_700_000_000, 1_700_000_000);
  mix(f.dir);
  const before = f.bytes("sound/mix.wav");
  silence(f.dir, "sound/sfx/hit.wav");
  assert.equal(reused(mix(f.dir)), false);
  const after = f.bytes("sound/mix.wav");
  assert.notDeepEqual(after, before);
  mix(f.dir, "--fresh");
  assert.deepEqual(f.bytes("sound/mix.wav"), after);
});

test("listen's kept stems are made again when a sound is another one", { timeout: 600_000 }, (t) => {
  const f = film(t);
  json(join(f.dir, "vault.json"), { root: "./vault" });
  makeWav(join(f.dir, "vault/sound/b/door.wav"), { dur: 0.3, freq: 300 });
  f.audio.sfx.push({ name: "door", at: 2.5, gain: -6 });
  f.save();
  for (const path of ["vault/sound/b/door.wav", "sound/sfx/hit.wav"])
    utimesSync(join(f.dir, path), 1_700_000_000, 1_700_000_000);
  const stems = () => {
    const run = spawnSync(SOUND, ["listen"], { cwd: f.dir, encoding: "utf8", timeout: 240_000 });
    assert.equal(run.status, 0, run.stderr);
    return [/kept stems/.test(run.stderr), f.bytes("renders/listen_stems/rest.wav")];
  };
  const [, first] = stems();
  assert.deepEqual(stems(), [true, first]);
  silence(f.dir, "vault/sound/b/door.wav");
  const [keptWithVaultSwap, second] = stems();
  assert.equal(keptWithVaultSwap, false, "a vault sound");
  assert.notDeepEqual(second, first);
  silence(f.dir, "sound/sfx/hit.wav");
  const [keptWithFilmSwap, third] = stems();
  assert.equal(keptWithFilmSwap, false, "a film sound");
  assert.notDeepEqual(third, second);
});
