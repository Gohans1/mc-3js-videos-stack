import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));

const writeTone = (file, peak, spike = peak) => {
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
  for (let i = 0; i < samples; i++)
    buf.writeInt16LE(Math.round(32767 * 10 ** ((i ? peak : spike) / 20)), 44 + i * 2);
  writeFileSync(file, buf);
};

const writeTornOgg = (dir, file) => {
  const whole = join(dir, "whole.ogg");
  const tone = "sine=frequency=440:duration=0.5";
  const args = ["-v", "error", "-f", "lavfi", "-i", tone, "-c:a", "libvorbis", whole];
  assert.equal(spawnSync("ffmpeg", args, { timeout: 30000 }).status, 0);
  const bytes = readFileSync(whole);
  const head = bytes.subarray(0, bytes.indexOf("OggS", 4));
  writeFileSync(file, Buffer.concat([head, bytes.subarray(bytes.lastIndexOf("OggS"))]));
};

const flaggedRows = (t, tones, timeline, choices) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-check-gain-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  for (const [name, levels] of Object.entries(tones)) {
    if (name.endsWith("-torn")) {
      writeTornOgg(dir, join(dir, `sound/sfx/${name}.ogg`));
      continue;
    }
    if (!name.endsWith("-mp3")) {
      writeTone(join(dir, `sound/sfx/${name}.wav`), ...levels);
      continue;
    }
    const faded = "min(1\\,min(t\\,0.2-t)*40)";
    const tone = `aevalsrc=${10 ** (levels[0] / 20)}*sin(2*PI*9000*t)*${faded}:s=44100:d=0.2`;
    const encoded = spawnSync(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", tone, join(dir, `sound/sfx/${name}.mp3`)],
      { timeout: 30000 },
    );
    assert.equal(encoded.status, 0);
  }
  const soundSources = Object.fromEntries(
    Object.keys(tones)
      .filter((name) => name.endsWith("-mp3"))
      .map((name) => [name, `sound/sfx/${name}.mp3`]),
  );
  if (choices) writeFileSync(join(dir, "choices.json"), JSON.stringify(choices));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx", soundSources },
    }),
  );
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(timeline));

  const run = spawnSync("bun", [CHECK, "--json"], { cwd: dir, encoding: "utf8", timeout: 30000 });
  const flagged = JSON.parse(run.stdout).warnings.filter((w) =>
    /full scale|could not read loudness/.test(w),
  );
  return flagged.map((w) => w.split(" gain ")[0]);
};

test("a large gain is flagged only when it lifts the file's own peak past full scale", (t) => {
  const flagged = flaggedRows(
    t,
    { breath: [-30], chew: [-6] },
    {
      tracks: [{ id: "t1", name: "Loud", gain: 8 }],
      beds: [],
      sfx: [
        { name: "breath", at: 1, gain: 20 },
        { name: "chew", at: 2, gain: 20 },
        { name: "breath", at: 3, gain: 24, track: "t1" },
      ],
    },
  );
  assert.deepEqual(flagged, ['⚠ sfx[1] "chew"', '⚠ sfx[2] "breath"']);
});

test("the gain warning judges the sound choices.json puts in the mix, level-matched as mix does", (t) => {
  const flagged = flaggedRows(
    t,
    { wind: [-30], click: [-30, -3], knock: [-30, -3], hush: [-30], roar: [-10], purr: [-30], hum: [-30] },
    {
      beds: [],
      sfx: [
        { name: "wind", at: 1, gain: 20, try: ["click"] },
        { name: "knock", at: 2, gain: 20, try: ["hush"] },
        { name: "roar", at: 3, gain: 14, try: ["purr"] },
        { name: "hum", at: 4, gain: 10 },
      ],
    },
    { wind: { set: "click" }, knock: { set: "hush" }, roar: { set: "purr" }, hum: { set: "hum", gain: 16 } },
  );
  assert.deepEqual(flagged, ['⚠ sfx[0] "click"', '⚠ sfx[2] "purr"', '⚠ sfx[3] "hum"']);
});

test("the gain warning reads a high-pitched MP3's true peak", (t) => {
  const flagged = flaggedRows(
    t,
    { "door-mp3": [-6], "rain-mp3": [-30] },
    {
      beds: [],
      sfx: [
        { name: "door-mp3", at: 1, gain: 20 },
        { name: "rain-mp3", at: 2, gain: 20 },
      ],
    },
  );
  assert.deepEqual(flagged, ['⚠ sfx[0] "door-mp3"']);
});

test("the gain warning says once which sound it could not read, instead of passing it", (t) => {
  const flagged = flaggedRows(
    t,
    { "scrape-torn": [], chew: [-6] },
    {
      beds: [],
      sfx: [
        { name: "scrape-torn", at: 1, gain: 20 },
        { name: "scrape-torn", at: 2, gain: 20 },
        { name: "chew", at: 3, gain: 20 },
      ],
    },
  );
  assert.equal(flagged.length, 2);
  assert.match(flagged[0], /scrape-torn\.ogg: could not read loudness/);
  assert.equal(flagged[1], '⚠ sfx[2] "chew"');
});
