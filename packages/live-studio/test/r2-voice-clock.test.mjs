import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { buildVoiceCues } from "../../../scripts/voice/cues.ts";
import { registerR2VoiceScriptCommands } from "../src/film-engine/r2-voice-script.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";
import { compileLayerTiming } from "../src/layer-timing.mjs";

const tmpDir = mkdtempSync(join(tmpdir(), "studio-r2-voice-clock-"));
after(() => rmSync(tmpDir, { recursive: true, force: true }));

const WORDS = [
  ["one", 0.5, 1],
  ["two", 1, 1.5],
  ["three", 1.5, 2],
  ["four", 4, 4.5],
  ["five", 5, 5.5],
  ["six", 6, 6.5],
  ["seven", 6.5, 7],
].map(([w, s, e]) => ({ w, s, e }));

const SPLICED = [
  { at: 0, start: 0, length: 3 },
  { at: 3, start: 4.8, length: 2.5 },
];
const MOVED = [
  { at: 0, start: 4.8, length: 2.5 },
  { at: 2.5, start: 0, length: 2 },
];
const UNFOLLOWED = { speeds: [], freezes: [], cuts: [], gaps: [] };

const film = (name, bricks, timing = {}) => {
  const dir = join(tmpDir, name);
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  const put = (rel, data) => writeFileSync(join(dir, rel), JSON.stringify(data));
  put("package.json", {
    name,
    "live-studio": {
      soundTimeline: "src/timeline/audio.json",
      timingTimeline: "src/timeline/timing.json",
    },
  });
  put("src/edit.json", { end: 10 });
  put("renders/live/voice_map.json", { lines: [{ s: 0.5, e: 7, words: WORDS }] });
  put("src/timeline/audio.json", {
    narration: "narration",
    beds: [],
    sfx: bricks.map((b) => ({ name: "narration", gain: 1, ...b })),
  });
  put("src/timeline/timing.json", timing);
  return dir;
};

const registry = new CommandRegistry();
registerR2VoiceScriptCommands(registry);
const run = async (dir, id, params, options = {}) =>
  registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...options }));
const heard = (dir) => buildVoiceCues(dir).lines.flatMap((l) => l.words);
const said = (dir) => heard(dir).map((w) => w.w).join(" ");
const json = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), "utf8"));

test("voice.cut removes exactly the asked words when the voice does not follow the picture's Speed", async () => {
  const dir = film("speed", SPLICED, {
    speeds: [{ from: 0, to: 2, rate: 0.5 }],
    layerKinds: Object.fromEntries(
      ["voice", "sfx", "audio"].map((k) => [k, { base: UNFOLLOWED, changes: [] }]),
    ),
  });
  const found = await run(dir, "voice.search", { query: "four" });
  assert.equal(found.result.count, 0, "a spliced-out word is not on the film");

  const dry = await run(dir, "voice.cut", { fromWord: 1, toWord: 2 }, { dryRun: true });
  assert.equal(dry.result.removedText, "two three");
  assert.equal(said(dir), "one two three five six seven");

  const audioBefore = compileLayerTiming(json(dir, "src/timeline/timing.json"), 10, "audio").duration;
  const cut = await run(dir, "voice.cut", { fromWord: 1, toWord: 2 });
  assert.equal(cut.ok, true, cut.error);
  assert.equal(said(dir), "one five six seven");
  const audioAfter = compileLayerTiming(json(dir, "src/timeline/timing.json"), 10, "audio").duration;
  assert.ok(Math.abs(audioBefore - audioAfter - 1) < 0.05, `beds ${audioBefore} -> ${audioAfter}`);
});

test("voice.cut follows moved narration bricks, one cut for each place the words are heard", async () => {
  const dir = film("moved", MOVED);
  const cut = await run(dir, "voice.cut", { fromWord: 2, toWord: 4 });
  assert.equal(cut.ok, true, cut.error);
  assert.equal(cut.result.count, 2);
  assert.equal(said(dir), "six seven one two");
});

test("voice.lift trims the narration brick around the words instead of dropping it", async () => {
  const dir = film("lift", SPLICED);
  const before = heard(dir);
  const lift = await run(dir, "voice.lift", { fromWord: 1, toWord: 1 });
  assert.equal(lift.ok, true, lift.error);
  assert.deepEqual(
    heard(dir),
    before.filter((w) => w.w !== "two"),
  );
});

test("voice.cut refuses words a picture cut cannot remove and writes nothing", async () => {
  const dir = film("hold", SPLICED, {
    freezes: [{ at: 1, duration: 1 }],
    layerKinds: { voice: { base: UNFOLLOWED, changes: [] } },
  });
  const before = readFileSync(join(dir, "src/timeline/timing.json"), "utf8");
  const cut = await run(dir, "voice.cut", { fromWord: 1, toWord: 1 });
  assert.equal(cut.ok, false);
  assert.match(cut.error, /two/);
  assert.equal(readFileSync(join(dir, "src/timeline/timing.json"), "utf8"), before);
});

test("voice.lift still clears captions on a film whose voice is not placed by narration bricks", async () => {
  const dir = film("unbricked", []);
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [{ name: "pop", at: 1.2, gain: 1 }] }));
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({ items: [{ id: "c", from: 1, to: 1.5, text: "two", x: 0.5, y: 0.8 }] }),
  );
  const lift = await run(dir, "voice.lift", { fromWord: 1, toWord: 1 });
  assert.equal(lift.ok, true, lift.error);
  assert.deepEqual(json(dir, "src/timeline/text.json").items, []);
});
