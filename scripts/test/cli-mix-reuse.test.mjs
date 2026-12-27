import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { listCompareVideos } from "../../packages/live-studio/src/compare-videos.mjs";
import { film, json, makeWav, mix, reused, SOUND } from "./mix-film.mjs";

test("unchanged sound is reused sample for sample, as --fresh would build it", { timeout: 300_000 }, (t) => {
  const f = film(t);
  const { dir } = f;
  assert.equal(reused(mix(dir)), false);
  const built = f.bytes("sound/mix.wav");
  const raw = f.bytes("sound/mix_raw.wav");
  assert.equal(reused(mix(dir)), true);
  assert.deepEqual(f.bytes("sound/mix.wav"), built);
  assert.equal(reused(mix(dir, "--fresh")), false);
  assert.deepEqual(f.bytes("sound/mix_raw.wav"), raw);
  assert.deepEqual(f.bytes("sound/mix.wav"), built);
});

test("every input that shapes the sound rebuilds it", { timeout: 600_000 }, (t) => {
  const f = film(t);
  const { dir, audio, save } = f;
  mix(dir);

  const changes = {
    "a sound file": () => makeWav(join(dir, "sound/sfx/hit.wav"), { dur: 0.4, freq: 660 }),
    "the voice file": () =>
      makeWav(join(dir, "assets/public/agent/full_voice.wav"), { dur: 1.5, freq: 330 }),
    "a moved cue": () => ((audio.sfx[1].at = 0.6), save()),
    "a cue's level": () => ((audio.sfx[1].gain = -10), save()),
    "a bed's duck": () => ((audio.beds[0].duck = 12), save()),
    "a track's level": () => ((audio.tracks[0].gain = -3), save()),
    "a muted track": () => ((audio.tracks[0].mute = true), save()),
    "a muted cue": () => ((audio.sfx[3].muted = true), save()),
    "a studio choice": () => json(join(dir, "choices.json"), { hum: { gain: 0.5 } }),
    "the timing": () =>
      json(join(dir, "src/timeline/timing.json"), { speeds: [{ from: 1, to: 2, rate: 2 }] }),
    "the film's length": () =>
      json(join(dir, "src/edit.json"), { end: 3.5, voice: { lines: [[0.2, 1.2]] } }),
  };
  let before = f.bytes("sound/mix.wav");
  for (const [what, change] of Object.entries(changes)) {
    change();
    assert.equal(reused(mix(dir)), false, `${what} changed: a rebuild`);
    const now = f.bytes("sound/mix.wav");
    assert.notDeepEqual(now, before, `${what} changed: other samples`);
    before = now;
  }
});

test("a new loudness target is applied to the reused samples", (t) => {
  const f = film(t);
  mix(f.dir);
  const loud = f.bytes("sound/mix.wav");
  f.audio.lufs = -24;
  f.save();
  mix(f.dir);
  const quiet = f.bytes("sound/mix.wav");
  assert.notDeepEqual(quiet, loud);
  mix(f.dir, "--fresh");
  assert.deepEqual(f.bytes("sound/mix.wav"), quiet);
});

const picture = (dir, size) => {
  const video = join(dir, "renders/draft_video.mp4");
  mkdirSync(dirname(video), { recursive: true });
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=${size}:r=24:d=3`, "-c:v", "libx264", video],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(made.status, 0, made.stderr);
  return video;
};

test("a picture that does not decode stops the mix before anything is replaced", (t) => {
  const f = film(t);
  const video = picture(f.dir, "64x64");
  mix(f.dir, "renders/draft_video.mp4");
  const kept = [f.bytes("renders/draft.mp4"), f.bytes("sound/mix.wav"), f.bytes("sound/mix_raw.wav")];
  const broken = readFileSync(video);
  const data = broken.indexOf("mdat") + 1000;
  broken.fill(0x55, data, data + 1500);
  writeFileSync(video, broken);
  f.audio.sfx[1].gain = -12;
  f.save();
  const run = spawnSync(SOUND, ["mix", "renders/draft_video.mp4"], {
    cwd: f.dir,
    encoding: "utf8",
    timeout: 90_000,
  });
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /picture check failed/);
  assert.deepEqual(
    [f.bytes("renders/draft.mp4"), f.bytes("sound/mix.wav"), f.bytes("sound/mix_raw.wav")],
    kept,
  );
  assert.equal(existsSync(join(f.dir, "renders/draft.mp4")), true);
});

test("a vault sound is found by name, and the film's own file of that name replaces it", (t) => {
  const f = film(t);
  json(join(f.dir, "vault.json"), { root: "./vault" });
  makeWav(join(f.dir, "vault/sound/b/door.wav"), { dur: 0.3, freq: 300 });
  makeWav(join(f.dir, "vault/mc-sound/a/door.wav"), { dur: 0.3, freq: 600 });
  f.audio.sfx.push({ name: "door", at: 2.5, gain: -6 });
  f.save();
  const found = () =>
    JSON.parse(
      spawnSync(SOUND, ["mix", "--resolve-audio"], {
        cwd: f.dir,
        input: JSON.stringify({ names: ["door", "hit", "none"] }),
        encoding: "utf8",
      }).stdout,
    );
  assert.deepEqual(found(), { door: "vault/sound/b/door.wav", hit: "sound/sfx/hit.wav", none: null });
  mix(f.dir);
  makeWav(join(f.dir, "sound/sfx/door.wav"), { dur: 0.3, freq: 900 });
  assert.equal(found().door, "sound/sfx/door.wav");
  assert.equal(reused(mix(f.dir)), false);
});

test("the mix cache never shows up as a film video", (t) => {
  const { dir } = film(t);
  mkdirSync(join(dir, "renders/mix_cache"), { recursive: true });
  writeFileSync(join(dir, "renders/draft.mp4"), "mp4");
  writeFileSync(join(dir, "renders/mix_cache/mix-0a1b.webm"), "webm");
  assert.deepEqual(
    listCompareVideos(dir).videos.map((v) => v.path),
    ["renders/draft.mp4"],
  );
});
