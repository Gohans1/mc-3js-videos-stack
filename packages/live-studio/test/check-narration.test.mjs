import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));

const writeWav = (file, seconds = 0.5) => {
  const rate = 8000;
  const samples = Math.max(1, Math.round(rate * seconds));
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  writeFileSync(file, buf);
};

const makeFilm = (t, audioJson) => {
  const dir = mkdtempSync(join(tmpdir(), "check-narration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ voice: { edits: {}, warp: [] }, beats: {}, end: 5 }),
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        sfx: "sound/sfx",
        soundVault: false,
      },
    }),
  );
  writeWav(join(dir, "sound/sfx/narration.wav"), 0.5);
  const setAudio = (data) =>
    writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(data));
  setAudio(audioJson);
  const runCheck = () =>
    spawnSync("bun", [CHECK, "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, LIVE_PROJECT: dir },
    });
  return { setAudio, runCheck };
};

test("check flags voice:true with narration name when sfx has no active unmuted narration clip", (t) => {
  const { setAudio, runCheck } = makeFilm(t, {
    voice: true,
    narration: "narration",
    beds: [],
    sfx: [],
  });

  const empty = runCheck();
  assert.equal(empty.status, 1, empty.stdout + empty.stderr);
  assert.match(
    JSON.stringify(JSON.parse(empty.stdout).problems),
    /narration.*sfx|sfx.*narration/i,
  );

  setAudio({
    voice: true,
    narration: "narration",
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, dialogue: true, muted: true }],
  });
  const mutedClip = runCheck();
  assert.equal(mutedClip.status, 1, mutedClip.stdout + mutedClip.stderr);

  setAudio({
    voice: true,
    narration: "narration",
    tracks: [{ id: "v", kind: "sfx", mute: true }],
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, dialogue: true, track: "v" }],
  });
  const mutedTrack = runCheck();
  assert.equal(mutedTrack.status, 1, mutedTrack.stdout + mutedTrack.stderr);

  setAudio({
    voice: true,
    narration: "narration",
    beds: [],
    sfx: [{ name: "narration", at: 0, gain: 0, dialogue: true }],
  });
  const active = runCheck();
  assert.equal(active.status, 0, active.stdout + active.stderr);

  setAudio({
    voice: false,
    narration: "narration",
    beds: [],
    sfx: [],
  });
  const off = runCheck();
  assert.equal(off.status, 0, off.stdout + off.stderr);
});

test("check warns when the film runs on after the narration, and not when it ends with the last word", (t) => {
  const narrated = (at) => ({
    voice: true,
    narration: "narration",
    beds: [],
    sfx: [{ name: "narration", at, gain: 0, dialogue: true }],
  });
  const { setAudio, runCheck } = makeFilm(t, narrated(3.9));
  const warningsOf = () => JSON.parse(runCheck().stdout).warnings.join("\n");

  assert.match(warningsOf(), /runs 0\.60 s past the end of its narration/);

  setAudio(narrated(4.25));
  assert.doesNotMatch(warningsOf(), /past the end of its narration/);
});

test("check ignores beats.ts metadata keys in audio.json while still flagging real typos", (t) => {
  const { setAudio, runCheck } = makeFilm(t, {
    voice: false,
    beds: [
      {
        name: "narration",
        from: 0,
        to: 2,
        gain: -12,
        fadeIn: 0,
        fadeOut: 0,
        beat: 0,
        beatTo: 2,
        cue: "intro",
        cueTo: "mid",
        dt: 0,
        dtTo: 0,
        gen: "beats",
      },
    ],
    sfx: [{ name: "narration", at: 1, gain: 0, beat: 1, cue: "hit", dt: 0 }],
  });
  const clean = runCheck();
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout).warnings, []);

  setAudio({
    voice: false,
    beds: [],
    sfx: [{ name: "narration", at: 1, gain: 0, bests: [1] }],
  });
  const typo = runCheck();
  assert.equal(typo.status, 0, typo.stdout + typo.stderr);
  assert.match(
    JSON.parse(typo.stdout).warnings.join("\n"),
    /sfx\[0\] "bests": no key the mix reads; did you mean "beats"\?/,
  );
});
