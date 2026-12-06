import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { registerR2VoiceScriptCommands } from "../src/film-engine/r2-voice-script.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";

const tmpDir = mkdtempSync(join(tmpdir(), "studio-r2-voice-script-"));
after(() => rmSync(tmpDir, { recursive: true, force: true }));

const setupVoiceFilm = (name, overrides = {}) => {
  const dir = join(tmpDir, name);
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name,
      "live-studio": {
        soundTimeline: "src/timeline/audio.json",
        camTimeline: "src/timeline/cam.json",
        lightsTimeline: "src/timeline/lights.json",
        shotsTimeline: "src/timeline/shots.json",
        textTimeline: "src/timeline/text.json",
        timingTimeline: "src/timeline/timing.json",
        markersTimeline: "src/timeline/markers.json",
      },
    }),
  );

  const edit = overrides.edit ?? {
    end: 10,
    voice: {
      lines: [
        [0.2, 3.0],
        [3.8, 7.5],
      ],
      warp: [
        [0, 0],
        [10, 10],
      ],
      takes: [{ id: "t1", text: "Hello world." }],
    },
  };
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify(edit, null, 2));

  const voiceMap = overrides.voiceMap ?? {
    step: 0.04,
    peaks: [],
    lines: [
      {
        s: 0.2,
        e: 3.0,
        speaker: "Host",
        text: "Hello um world today.",
        words: [
          { w: "Hello", s: 0.2, e: 0.6 },
          { w: "um", s: 0.65, e: 0.85 },
          { w: "world", s: 0.9, e: 1.4 },
          { w: "today.", s: 2.2, e: 3.0 },
        ],
      },
      {
        s: 3.8,
        e: 7.5,
        speaker: "Guest",
        text: "You know this works.",
        words: [
          { w: "You", s: 3.8, e: 4.0 },
          { w: "know", s: 4.02, e: 4.3 },
          { w: "this", s: 4.35, e: 4.8 },
          { w: "works.", s: 4.85, e: 5.5 },
        ],
      },
    ],
  };
  writeFileSync(join(dir, "renders/live/voice_map.json"), JSON.stringify(voiceMap, null, 2));

  if (overrides.narration !== false) {
    writeFileSync(
      join(dir, "src/narration.txt"),
      overrides.narration ??
        "Hello um world today.\n\nYou know this works.\n\nMissing closing line.",
    );
  }

  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify(overrides.timing ?? { speeds: [], freezes: [], cuts: [] }, null, 2),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify(
      overrides.shots ?? [
        { id: "shot-1", t: 0, name: "Intro", customShotMeta: "keep" },
        { id: "shot-2", t: 6.0, name: "Close" },
      ],
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify(
      overrides.cam ?? [
        { id: "c1", t: 0, p: [0, 2, 5], l: [0, 1, 0] },
        { id: "c2", t: 5, p: [1, 2, 4], l: [0, 1, 0] },
      ],
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify(overrides.lights ?? { keys: [{ id: "l1", t: 0, preset: "noon" }] }, null, 2),
  );
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify(
      overrides.text ?? {
        preset: "zack-d-films",
        items: [{ kind: "text", from: 0.2, to: 3.0, text: "Hello world today." }],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, "src/timeline/markers.json"),
    JSON.stringify(overrides.markers ?? { items: [] }, null, 2),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify(overrides.audio ?? { beds: [], sfx: [] }, null, 2),
  );
  return dir;
};

const makeRegistry = () => {
  const reg = new CommandRegistry();
  registerR2VoiceScriptCommands(reg);
  return reg;
};

test("voice.inspect and voice.search report words, speakers, pauses, fillers, and warped clocks", async () => {
  const dir = setupVoiceFilm("inspect-search", {
    edit: {
      end: 10,
      voice: {
        lines: [[0.2, 3.0], [3.8, 7.5]],
        warp: [[0, 0], [10, 20]],
      },
    },
    timing: {
      cuts: [{ from: 1.0, to: 1.5 }],
      speeds: [],
      freezes: [],
    },
  });
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const insp = await reg.execute("voice.inspect", { minPause: 0.5 }, ctx);
  assert.equal(insp.ok, true);
  assert.equal(insp.result.wordCount, 8);
  assert.equal(insp.result.lineCount, 2);
  assert.ok(insp.result.wpm > 0);
  assert.equal(insp.result.speakers.length, 2);
  assert.equal(insp.result.editVoice.warpCount, 2);
  const w0 = insp.result.words[0];
  assert.equal(w0.voice.s, 0.2);
  assert.equal(w0.scene.s, 0.4);
  assert.equal(w0.heard.s, 0.4);
  assert.ok(insp.result.pauses.length >= 2);

  const searchWord = await reg.execute("voice.search", { query: "world", kind: "word" }, ctx);
  assert.equal(searchWord.ok, true);
  assert.equal(searchWord.result.count, 1);
  assert.deepEqual(searchWord.result.matches[0].wordIndices, [2]);

  const searchPhrase = await reg.execute("voice.search", { query: "you know", kind: "phrase" }, ctx);
  assert.equal(searchPhrase.ok, true);
  assert.equal(searchPhrase.result.count, 1);
  assert.deepEqual(searchPhrase.result.matches[0].wordIndices, [4, 5]);

  const searchFiller = await reg.execute("voice.search", { kind: "filler" }, ctx);
  assert.equal(searchFiller.ok, true);
  assert.equal(searchFiller.result.count, 2);

  const searchPause = await reg.execute("voice.search", { kind: "pause", minPause: 1.5, speaker: "Host" }, ctx);
  assert.equal(searchPause.ok, true);
  assert.equal(searchPause.result.count, 1);

  await assert.rejects(() => reg.execute("voice.search", { regex: "[" }, ctx), /Invalid regex/i);
});

test("voice.removePauses snaps to frame grid without clipping words and respects dryRun", async () => {
  const dir = setupVoiceFilm("remove-pauses");
  const reg = makeRegistry();

  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const beforeTiming = readFileSync(join(dir, "src/timeline/timing.json"), "utf8");
  const dryRes = await reg.execute("voice.removePauses", { minPause: 0.45, margin: 0.05, fps: 30 }, dryCtx);
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.result.dryRun, true);
  assert.equal(dryRes.result.count, 2);
  assert.equal(readFileSync(join(dir, "src/timeline/timing.json"), "utf8"), beforeTiming);

  const ctx = await createEngineContext({ projectDir: dir, offline: true });
  const res = await reg.execute("voice.removePauses", { minPause: 0.45, margin: 0.05, fps: 30 }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.result.count, 2);
  assert.ok(res.result.cuts[0].from > res.result.cuts[1].from);
  for (const cut of res.result.cuts) {
    assert.ok(Math.abs(cut.from * 30 - Math.round(cut.from * 30)) < 1e-4);
    assert.ok(Math.abs(cut.to * 30 - Math.round(cut.to * 30)) < 1e-4);
    assert.ok(cut.from >= 1.4 && cut.to <= 3.8);
  }
  const savedTiming = JSON.parse(readFileSync(join(dir, "src/timeline/timing.json"), "utf8"));
  assert.equal(savedTiming.cuts.length, 2);
});

test("voice.removeFillers cuts fillers without clipping adjacent kept words across timingCut and extract", async () => {
  const dirA = setupVoiceFilm("remove-fillers-timing");
  const reg = makeRegistry();
  const ctxA = await createEngineContext({ projectDir: dirA, offline: true });

  const resA = await reg.execute("voice.removeFillers", { margin: 0.03, fps: 30, mode: "timingCut" }, ctxA);
  assert.equal(resA.ok, true);
  assert.equal(resA.result.count, 2);
  const [cutLater, cutEarlier] = resA.result.cuts;
  assert.ok(cutEarlier.from >= 0.6 && cutEarlier.to <= 0.9, "must not clip Hello (..0.6) or world (0.9..)");
  assert.ok(cutLater.from >= 3.0 && cutLater.to <= 4.35, "must not clip today (..3.0) or this (4.35..)");

  const dirB = setupVoiceFilm("remove-fillers-extract");
  const ctxB = await createEngineContext({ projectDir: dirB, offline: true });
  const resB = await reg.execute(
    "voice.removeFillers",
    { margin: 0.03, fps: 30, mode: "extract", lanes: ["shots", "cam", "text"] },
    ctxB,
  );
  assert.equal(resB.ok, true);
  const shotsAfter = JSON.parse(readFileSync(join(dirB, "src/timeline/shots.json"), "utf8"));
  assert.ok(shotsAfter[1].t < 6.0, "shot-2 should ripple earlier after right-to-left extract");
  assert.equal(shotsAfter[0].customShotMeta, "keep");
});

test("voice.cut and voice.lift support wordIndices, fromWord+toWord, timecodes, and lone-bound guard", async () => {
  const dir = setupVoiceFilm("voice-cut-lift");
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  await assert.rejects(() => reg.execute("voice.cut", { from: 1 }, ctx), /both "from" and "to"/i);
  await assert.rejects(() => reg.execute("voice.lift", { fromWord: 1 }, ctx), /both "fromWord" and "toWord"/i);

  const cutRes = await reg.execute("voice.cut", { wordIndices: [1, 4, 5], fps: 30 }, ctx);
  assert.equal(cutRes.ok, true);
  assert.equal(cutRes.result.count, 2);
  assert.ok(cutRes.result.cuts[0].from > cutRes.result.cuts[1].from);

  const liftRes = await reg.execute(
    "voice.lift",
    { fromWord: 0, toWord: 2, lanes: ["text"] },
    ctx,
  );
  assert.equal(liftRes.ok, true);
  const textAfter = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
  assert.ok(textAfter.items[0].from >= 1.4);

  const tcCut = await reg.execute("voice.cut", { from: "0:05", to: "0:05.5" }, ctx);
  assert.equal(tcCut.ok, true);
});

test("voice.speaker.rename updates voice_map.json and .studio/speakers.json atomically and honors dryRun", async () => {
  const dir = setupVoiceFilm("speaker-rename");
  const reg = makeRegistry();

  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const beforeVm = readFileSync(join(dir, "renders/live/voice_map.json"), "utf8");
  const dryRes = await reg.execute("voice.speaker.rename", { from: "Host", to: "Narrator" }, dryCtx);
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.result.renamedWords, 4);
  assert.equal(readFileSync(join(dir, "renders/live/voice_map.json"), "utf8"), beforeVm);
  assert.equal(existsSync(join(dir, ".studio/speakers.json")), false);

  const ctx = await createEngineContext({ projectDir: dir, offline: true });
  const res = await reg.execute(
    "voice.speaker.rename",
    { from: "Host", to: "Narrator", indices: [0, 1, 2, 3] },
    ctx,
  );
  assert.equal(res.ok, true);
  assert.equal(res.result.renamedWords, 4);
  assert.equal(res.result.renamedLines, 1);

  const vm = JSON.parse(readFileSync(join(dir, "renders/live/voice_map.json"), "utf8"));
  assert.equal(vm.lines[0].speaker, "Narrator");
  assert.equal(vm.lines[0].words[0].speaker, "Narrator");
  assert.equal(vm.lines[1].speaker, "Guest");
  assert.equal(existsSync(join(dir, ".studio/speakers.json")), true);

  const outsideRes = await reg.execute(
    "voice.speaker.rename",
    { from: "Guest", to: "X", voiceMapPath: "../../outside.json" },
    ctx,
  );
  assert.equal(outsideRes.ok, false);
  assert.match(outsideRes.error, /escapes film directory/i);
});

test("script.coverage, script.cues, and script.toShots align narration, shots, and clocks", async () => {
  const dir = setupVoiceFilm("script-tools");
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const cov = await reg.execute("script.coverage", { maxShotSec: 4.0 }, ctx);
  assert.equal(cov.ok, true);
  assert.equal(cov.result.totalScriptLines, 3);
  assert.equal(cov.result.coveredScriptLines, 2);
  assert.equal(cov.result.uncoveredLines.length, 1);
  assert.equal(cov.result.uncoveredLines[0].text, "Missing closing line.");
  assert.ok(cov.result.longShots.some((sh) => sh.name === "Intro" && sh.duration === 6));

  const cuesQ = await reg.execute("script.cues", { query: "world today" }, ctx);
  assert.equal(cuesQ.ok, true);
  assert.equal(cuesQ.result.count, 1);
  assert.equal(cuesQ.result.cues[0].scene.from, 0.9);
  assert.equal(cuesQ.result.cues[0].scene.to, 3.0);

  const cuesLine = await reg.execute("script.cues", { line: 1 }, ctx);
  assert.equal(cuesLine.ok, true);
  assert.equal(cuesLine.result.cues[0].scene.from, 3.8);

  const cuesRegex = await reg.execute("script.cues", { regex: "works\\.$" }, ctx);
  assert.equal(cuesRegex.ok, true);
  assert.equal(cuesRegex.result.count, 1);

  const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true });
  const beforeShots = readFileSync(join(dir, "src/timeline/shots.json"), "utf8");
  const dryShots = await reg.execute("script.toShots", { mode: "sentences", target: "shots" }, dryCtx);
  assert.equal(dryShots.ok, true);
  assert.equal(dryShots.result.dryRun, true);
  assert.equal(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"), beforeShots);

  const toShots = await reg.execute("script.toShots", { mode: "sentences", target: "shots", replace: false }, ctx);
  assert.equal(toShots.ok, true);
  assert.ok(toShots.result.totalShots >= 2);
  const savedShots = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
  assert.equal(savedShots[0].customShotMeta, "keep");

  const toMarkers = await reg.execute("script.toShots", { mode: "paragraphs", target: "markers" }, ctx);
  assert.equal(toMarkers.ok, true);
  assert.equal(toMarkers.result.createdCount, 2);
  const savedMarkers = JSON.parse(readFileSync(join(dir, "src/timeline/markers.json"), "utf8"));
  assert.equal(savedMarkers.items.length, 2);
});

test("r2-voice-script rejects FORBIDDEN_KEYS and NaN/Infinity", async () => {
  const dir = setupVoiceFilm("sec-voice-proj");
  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const badProto = JSON.parse('{"__proto__":{"x":1},"minPause":0.4}');
  await assert.rejects(() => reg.execute("voice.inspect", badProto, ctx), /Forbidden/i);
  await assert.rejects(
    () => reg.execute("voice.speaker.rename", { from: "Host", to: "__proto__" }, ctx),
    /Invalid to name/i,
  );
  await assert.rejects(
    () => reg.execute("voice.speaker.rename", { from: "Host", to: "constructor" }, ctx),
    /Invalid to name/i,
  );
  await assert.rejects(
    () => reg.execute("voice.removePauses", { minPause: Number.NaN }, ctx),
    /expects number|Non-finite/i,
  );
  await assert.rejects(
    () => reg.execute("script.coverage", { maxShotSec: Number.POSITIVE_INFINITY }, ctx),
    /expects number|Non-finite/i,
  );

  const travScript = await reg.execute("script.coverage", { narrationPath: "../../outside.txt" }, ctx);
  assert.equal(travScript.ok, false);
  assert.match(travScript.error, /escapes film directory/i);

  const travVm = await reg.execute("voice.inspect", { voiceMapPath: "../../outside.json" }, ctx);
  assert.equal(travVm.ok, false);
  assert.match(travVm.error, /escapes film directory/i);
});

test("multi-speaker voice.removePauses does not cut intervening speaker and partial rename preserves untouched words", async () => {
  const dir = setupVoiceFilm("multi-speaker-safety", {
    edit: { end: 10, voice: { lines: [[0, 2], [2.2, 6], [6.2, 8]], warp: [] } },
    voiceMap: {
      step: 0.04,
      peaks: [],
      lines: [
        {
          s: 0,
          e: 2,
          speaker: "Host",
          text: "Host opens.",
          words: [
            { w: "Host", s: 0.0, e: 0.8 },
            { w: "opens.", s: 0.9, e: 2.0 },
          ],
        },
        {
          s: 2.2,
          e: 6.0,
          speaker: "Guest",
          text: "Guest speaks.",
          words: [
            { w: "Guest", s: 2.2, e: 4.0 },
            { w: "speaks.", s: 4.1, e: 6.0 },
          ],
        },
        {
          s: 6.2,
          e: 8.0,
          speaker: "Host",
          text: "Host closes.",
          words: [
            { w: "Host", s: 6.2, e: 7.0 },
            { w: "closes.", s: 7.1, e: 8.0 },
          ],
        },
      ],
    },
  });

  const reg = makeRegistry();
  const ctx = await createEngineContext({ projectDir: dir, offline: true });

  const hostInspect = await reg.execute("voice.inspect", { speaker: "Host", minPause: 0.45 }, ctx);
  assert.equal(hostInspect.ok, true);
  assert.equal(hostInspect.result.pauseCount, 0);

  const hostPauses = await reg.execute("voice.search", { kind: "pause", speaker: "Host", minPause: 0.45 }, ctx);
  assert.equal(hostPauses.ok, true);
  assert.equal(hostPauses.result.count, 0);

  const rmPauses = await reg.execute("voice.removePauses", { speaker: "Host", minPause: 0.45, margin: 0.05 }, ctx);
  assert.equal(rmPauses.ok, true);
  assert.equal(rmPauses.result.count, 0);

  const partialRename = await reg.execute(
    "voice.speaker.rename",
    { from: "Host", to: "Narrator", indices: [0] },
    ctx,
  );
  assert.equal(partialRename.ok, true);
  assert.equal(partialRename.result.renamedWords, 1);
  assert.equal(partialRename.result.renamedLines, 0);

  const afterInspect = await reg.execute("voice.inspect", {}, ctx);
  assert.equal(afterInspect.ok, true);
  assert.equal(afterInspect.result.words[0].speaker, "Narrator");
  assert.equal(afterInspect.result.words[1].speaker, "Host");
});

test("voice-script --dry-run --diff produces non-empty diff with zero disk writes", async () => {
  const dir = setupVoiceFilm("dry-diff-voice");
  const reg = makeRegistry();
  const diffCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true, wantDiff: true });
  const beforeTiming = readFileSync(join(dir, "src/timeline/timing.json"), "utf8");

  const res = await reg.execute("voice.removePauses", { minPause: 0.45, margin: 0.05, fps: 30 }, diffCtx);
  assert.equal(res.ok, true);
  assert.equal(res.dryRun, true);
  assert.deepEqual(res.changed, ["timing"]);
  assert.ok(res.diff?.timing?.changed, "expected non-empty timing diff under --dry-run --diff");
  assert.equal(readFileSync(join(dir, "src/timeline/timing.json"), "utf8"), beforeTiming);
});
