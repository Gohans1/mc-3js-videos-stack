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

const film = (name, bricks, timing = {}, words = WORDS) => {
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
  put("renders/live/voice_map.json", { lines: [{ s: 0.5, e: 7, words }] });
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
  assert.match(lift.warnings.join(" "), /voice still plays/);
});

const SHORT = [
  { w: "one", s: 0.5, e: 1 },
  { w: "a", s: 1.9, e: 1.92 },
  { w: "two", s: 3, e: 3.5 },
];

test("a short word no cut touched is heard under 2x speed and survives removePauses", async () => {
  const dir = film("short", [{ at: 0, start: 0, length: 7 }], { speeds: [{ from: 0, to: 4, rate: 2 }] }, SHORT);
  assert.equal(said(dir), "one a two");
  const done = await run(dir, "voice.removePauses", { minPause: 0.2 });
  assert.equal(done.ok, true, done.error);
  assert.ok(done.result.cuts.length > 0);
  assert.equal(said(dir), "one a two");
});

test("only what a brick edge left of a word is a sliver, not a word split between two bricks", () => {
  const split = film(
    "split",
    [
      { at: 0, start: 0, length: 1.91 },
      { at: 1.91, start: 1.91, length: 1.1 },
    ],
    {},
    SHORT,
  );
  assert.equal(said(split), "one a");
});

test("voice.removePauses keeps even the sliver an earlier edit left", async () => {
  const dir = film("sliver", [
    { at: 0, start: 0, length: 1.51 },
    { at: 1.51, start: 3.5, length: 2 },
  ]);
  const sounding = () =>
    buildVoiceCues(dir, undefined, { keepSlivers: true }).lines.flatMap((l) => l.words.map((w) => w.w));
  assert.deepEqual(sounding(), ["one", "two", "three", "four", "five"]);
  assert.equal(said(dir), "one two four five");
  const done = await run(dir, "voice.removePauses", { minPause: 0.3 });
  assert.equal(done.ok, true, done.error);
  assert.deepEqual(sounding(), ["one", "two", "three", "four", "five"]);
});

test("two copies of a word are two matches, and a time cut takes one", async () => {
  const dir = film("twice", [
    { at: 0, start: 4, length: 0.5 },
    { at: 0.5, start: 4, length: 0.5 },
  ]);
  const found = await run(dir, "voice.search", { query: "four" });
  assert.equal(found.result.count, 2);
  const { s, e } = found.result.matches[1].scene;
  const cut = await run(dir, "voice.cut", { from: s, to: e });
  assert.equal(cut.ok, true, cut.error);
  assert.equal(said(dir), "four");
});

test("a speech cut names each bed it joins and the heard second of the join", async () => {
  const dir = film("joins", SPLICED);
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      narration: "narration",
      beds: [
        { name: "intro", from: 0, to: 1, gain: 1 },
        { name: "wind", from: 0, to: 7, gain: 1 },
      ],
      sfx: SPLICED.map((b) => ({ name: "narration", gain: 1, ...b })),
    }),
  );
  const cut = await run(dir, "voice.cut", { fromWord: 4, toWord: 4 });
  assert.equal(cut.ok, true, cut.error);
  assert.deepEqual(cut.result.joins, [{ bed: "wind", heard: cut.result.cuts[0].from }]);
});

test("voice.removePauses writes nothing when the cut would shorten a word it keeps", async () => {
  const dir = film(
    "trimmed",
    [{ at: 0, start: 0, length: 3 }],
    { freezes: [{ at: 1.05, duration: 0.8 }], layerKinds: { voice: { base: UNFOLLOWED, changes: [] } } },
    [
      { w: "keep", s: 0.5, e: 1 },
      { w: "banana", s: 1, e: 1.5 },
      { w: "after", s: 2.2, e: 2.7 },
    ],
  );
  const before = readFileSync(join(dir, "src/timeline/timing.json"), "utf8");
  const done = await run(dir, "voice.removePauses", { minPause: 0.3 });
  assert.equal(done.ok, false);
  assert.match(done.error, /banana/);
  assert.equal(readFileSync(join(dir, "src/timeline/timing.json"), "utf8"), before);
});

test("the from= to= a refused word cut suggests takes that word", async () => {
  const dir = film("overlap", [{ at: 0, start: 0, length: 3 }], {}, [
    { w: "one", s: 0.5, e: 1.05 },
    { w: "two", s: 1, e: 1.5 },
  ]);
  const refused = await run(dir, "voice.cut", { fromWord: 0, toWord: 0 });
  assert.equal(refused.ok, false);
  const [, from, to] = refused.error.match(/from=([\d.]+) to=([\d.]+)/) ?? [];
  const cut = await run(dir, "voice.cut", { from: Number(from), to: Number(to) });
  assert.equal(cut.ok, true, cut.error);
  assert.equal(said(dir), "two");
});

for (const rate of [2, 0.5]) test(`a word that would move under a ${rate}x stretch refuses the cut and offers the mode that keeps it whole`, async () => {
  const dir = film(`under-speed-${rate}`, [{ at: 0, start: 0, length: 8 }], {
    speeds: [{ from: 0.75, to: 1.25, rate }],
  });
  const refused = await run(dir, "voice.cut", { fromWord: 1, toWord: 1, mode: "extract" });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Speed/);
  assert.doesNotMatch(refused.error, /from=\d/);
  assert.match(refused.error, /mode=timingCut/);
  const cut = await run(dir, "voice.cut", { fromWord: 1, toWord: 1, mode: "timingCut" });
  assert.equal(cut.ok, true, cut.error);
  assert.equal(cut.result.removedText, "two");
});

test("a refused cut suggests no from= to= that would leave the word heard", async () => {
  const dir = film("held", [{ at: 0, start: 0, length: 8 }], {
    freezes: [{ at: 1.75, duration: 1 }],
    layerKinds: Object.fromEntries(
      ["voice", "sfx", "audio"].map((k) => [k, { base: UNFOLLOWED, changes: [] }]),
    ),
  });
  const refused = await run(dir, "voice.cut", { fromWord: 2, toWord: 2 });
  assert.equal(refused.ok, false);
  assert.doesNotMatch(refused.error, /from=\d/);
});

test("a speech cut names the caption rows left across it", async () => {
  const dir = film("rows", SPLICED);
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      preset: "default",
      items: [
        { id: "across", kind: "text", from: 0.5, to: 2, text: "one two three", x: 0.5, y: 0.8 },
        { id: "clear", kind: "text", from: 4, to: 4.5, text: "six", x: 0.5, y: 0.8 },
        { id: "touching", kind: "text", from: 0.5, to: 1.005, text: "one", x: 0.5, y: 0.2 },
      ],
    }),
  );
  const cut = await run(dir, "voice.cut", { fromWord: 1, toWord: 1 });
  assert.equal(cut.ok, true, cut.error);
  const warned = cut.warnings.join(" ");
  assert.match(warned, /across/);
  assert.doesNotMatch(warned, /clear/);
  assert.doesNotMatch(warned, /touching/);
});

test("voice.lift clears the rows of a lane on its own clock at that lane's seconds", async () => {
  const dir = film("own-clock", SPLICED, {
    speeds: [{ from: 0, to: 2, rate: 0.5 }],
    layerKinds: Object.fromEntries(
      ["voice", "sfx", "audio", "text"].map((k) => [k, { base: UNFOLLOWED, changes: [] }]),
    ),
  });
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      preset: "default",
      items: [
        { id: "one", kind: "text", from: 0.5, to: 0.75, text: "one", x: 0.5, y: 0.8 },
        { id: "two", kind: "text", from: 1, to: 1.5, text: "two", x: 0.5, y: 0.8 },
      ],
    }),
  );
  const lift = await run(dir, "voice.lift", { fromWord: 1, toWord: 1 });
  assert.equal(lift.ok, true, lift.error);
  assert.deepEqual(
    json(dir, "src/timeline/text.json").items.map((i) => i.id),
    ["one"],
  );
});

test("a short word on a fast brick is not a sliver", () => {
  const dir = film("fast", [{ at: 0, start: 0, length: 1.75, rate: 4 }], {}, SHORT);
  assert.equal(said(dir), "one a two");
});

test("captions read a voice map that has only top-level words", () => {
  const dir = film("flat", SPLICED);
  writeFileSync(join(dir, "renders/live/voice_map.json"), JSON.stringify({ words: WORDS }));
  assert.equal(said(dir), "one two three five six seven");
});

test("a voice map with no word timings reports no silent gap as if the voice had been heard", () => {
  const dir = film("untimed", SPLICED);
  writeFileSync(join(dir, "renders/live/voice_map.json"), JSON.stringify({ lines: [] }));
  assert.deepEqual(buildVoiceCues(dir).gaps, []);
});
