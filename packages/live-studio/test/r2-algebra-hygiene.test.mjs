import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { UsageError } from "../src/film-engine/args.mjs";
import { registerR2AlgebraHygieneCommands } from "../src/film-engine/r2-algebra-hygiene.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const dirs = [];
const makeTempDir = (prefix = "r2-hygiene-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const makeRichFilm = () => {
  const dir = makeTempDir("r2-hygiene-film-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "public/studio-luts"), { recursive: true });
  mkdirSync(join(dir, ".studio/presets"), { recursive: true });

  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "r2-hygiene-film",
      "live-studio": {
        ratio: "16:9",
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        openfilmTimeline: "src/timeline/openfilm.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
        sfx: "sound/sfx",
        keyFiles: { "src/timeline/hero.json": "hero" },
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 24;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      end: 24,
      voice: { edits: {}, warp: [] },
      beats: {
        b0: { title: "Drop", at: 1, dur: 0.5, kind: "sound", sounds: [] },
        b1: { title: "Hit", at: 3, dur: 0.5, kind: "sound", sounds: [] },
      },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 50, handheld: "gentle", ease: "inOut" },
      { id: "c1", t: 2, p: [2, 2, 6], l: [0, 1, 0], fov: 45, cut: true, tailId: "c0" },
      { id: "c2", t: 6, p: [4, 2, 6], l: [0, 1, 0], fov: 40 },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      {
        id: "s0",
        t: 0,
        name: "Intro",
        stageId: "st1",
        adjust: { look: "teal-amber" },
        anim: { in: { fx: "fade", len: 0.3 } },
      },
      { id: "s1", t: 6, name: "Middle", stageId: "st2" },
      { id: "s2", t: 14, name: "Outro", stageId: "st3" },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({
      speeds: [{ from: 2, to: 6, rate: 1 }],
      freezes: [],
      velocity: [
        {
          from: 0,
          to: 4,
          music: "used_bed",
          beats: [1, 2, 3],
          effect: "flash",
          frequency: 1,
          speed: "fast",
          intensity: 60,
          enabled: true,
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      preset: "zack-d-films",
      items: [
        {
          id: "t0",
          kind: "text",
          preset: null,
          track: 0,
          from: 0,
          to: 3,
          text: "Hook title",
          x: 0.5,
          y: 0.8,
          size: 64,
          stroke: { color: "#000000", width: 4 },
          shadow: { color: "#000000", blur: 6, x: 2, y: 2 },
        },
        { id: "t1", kind: "text", track: 0, from: 5, to: 9, text: "Second line", x: 0.5, y: 0.8, size: 48 },
        { id: "t2", kind: "text", track: 1, from: 10, to: 14, text: "Hook title", x: 0.5, y: 0.8, size: 48 },
      ],
      tracks: {
        "0": { lock: false },
        "1": { lock: false },
        "2": { lock: false },
      },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({
      keys: [
        {
          id: "l0",
          t: 0,
          preset: "studio-three-point",
          fog: { mode: "linear", color: "#112233", near: 2, far: 20 },
          godrays: { enabled: true, density: 0.5 },
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({
      items: [
        {
          id: "a0",
          name: "Main Grade",
          from: 0,
          to: 8,
          track: 0,
          grade: {
            enabled: true,
            look: "warm",
            lut: { name: "Used", url: `/studio-luts/${"a".repeat(64)}.cube` },
          },
        },
      ],
      tracks: { "0": {}, "3": {} },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/openfilm.json"),
    JSON.stringify({
      items: [
        { id: "of0", asset: "overlays/spark", from: 1, to: 5, track: 0, x: 0.25, y: 0.5, size: 1, offset: 0 },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [
        {
          id: "b0",
          name: "used_bed",
          from: 0,
          to: 8,
          start: 1,
          gain: -12,
          fadeIn: 0,
          fadeOut: 0,
          track: "bgm",
          filters: ["lowpass=f=8000"],
          reverb: { space: "hall.wav", wet: 0.3 },
        },
        {
          id: "b1",
          name: "used_bed",
          from: 10,
          to: 14,
          start: 2,
          gain: -12,
          fadeIn: 0,
          fadeOut: 0,
          track: "bgm",
        },
      ],
      sfx: [{ id: "sfx0", name: "used_sfx", at: 4, gain: -6, track: "fx" }],
      tracks: [
        { id: "bgm", name: "Music", role: "bgm" },
        { id: "fx", name: "SFX", role: "impact" },
        { id: "unused_tr", name: "Empty", role: "custom" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/markers.json"),
    JSON.stringify({
      items: [
        { id: "m0", t: 2, name: "Beat 1", kind: "comment" },
        { id: "m1", t: 7, name: "Beat 2", kind: "chapter" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/hero.json"),
    JSON.stringify({ pos: [{ t: 0, at: [0, 0, 0] }, { t: 5, at: [5, 0, 0] }] }),
  );
  writeFileSync(join(dir, "sound/sfx/used_bed.wav"), "RIFF");
  writeFileSync(join(dir, "sound/sfx/used_sfx.wav"), "RIFF");
  writeFileSync(join(dir, "sound/sfx/orphan_clip.wav"), "RIFF");
  writeFileSync(join(dir, `public/studio-luts/${"a".repeat(64)}.cube`), "LUT");
  writeFileSync(join(dir, `public/studio-luts/${"b".repeat(64)}.cube`), "LUT");
  writeFileSync(join(dir, ".studio/presets/unused-preset.json"), "{}");
  return dir;
};

const makeRegistry = async () => {
  const registry = await buildFilmRegistry();
  registerR2AlgebraHygieneCommands(registry);
  return registry;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

describe("R2 Clipboard & Query (8 commands)", () => {
  test("edit.copy, edit.paste (autoFree + overwrite report + tailId remap), and edit.pasteInsert", async () => {
    const dir = makeRichFilm();
    const registry = await makeRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const dryCopy = await run("edit.copy", { from: 0, to: 3, slot: "dry-slot" }, { dryRun: true });
    expect(dryCopy.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/clipboard.json"))).toBe(false);

    const copy = await run("edit.copy", { from: 0, to: 3, slot: "hook" });
    expect(copy.ok).toBe(true);
    expect(copy.result.duration).toBe(3);
    expect(copy.result.counts.cam).toBe(2);
    expect(existsSync(join(dir, ".studio/clipboard.json"))).toBe(true);

    const pasteAutoFree = await run("edit.paste", { at: 5, slot: "hook", lanes: ["text"], autoFree: true });
    expect(pasteAutoFree.ok).toBe(true);
    expect(pasteAutoFree.result.overwritten).toEqual([]);
    const textAfterAuto = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
    const autoPasted = textAfterAuto.items.find((it) => it.id === pasteAutoFree.result.createdIds[0]);
    expect(autoPasted.track).toBe(1);

    const pasteOverwrite = await run("edit.paste", { at: 6, slot: "hook", lanes: ["text", "cam"] });
    expect(pasteOverwrite.ok).toBe(true);
    expect(pasteOverwrite.result.overwritten.length).toBeGreaterThan(0);
    expect(pasteOverwrite.result.overwritten[0]).toMatchObject({ doc: "text", id: "t1" });

    const camAfter = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
    const pastedCut = camAfter.find((k) => k.t === 8 && k.cut === true);
    expect(pastedCut).toBeDefined();
    expect(pastedCut.id).not.toBe("c1");
    expect(pastedCut.tailId).not.toBe("c0");
    expect(camAfter.some((k) => k.id === pastedCut.tailId && k.t === 6)).toBe(true);

    const insert = await run("edit.pasteInsert", { at: 5, slot: "hook", lanes: ["text", "markers"] });
    expect(insert.ok).toBe(true);
    expect(insert.result.shiftedCounts.markers).toBe(1);
    const markersAfter = JSON.parse(readFileSync(join(dir, "src/timeline/markers.json"), "utf8"));
    expect(markersAfter.items.find((m) => m.id === "m1").t).toBe(10);
  });

  test("edit.find, edit.label, edit.removeAttributes, edit.rippleDeleteHead, and edit.removeUnused", async () => {
    const dir = makeRichFilm();
    const registry = await makeRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const labeled = await run("edit.label", { lane: "text", id: "t0", label: "hero-hook", color: "#ffaa00" });
    expect(labeled.ok).toBe(true);

    const foundByLabel = await run("edit.find", { label: "hero-hook", regex: "Hook" });
    expect(foundByLabel.ok).toBe(true);
    expect(foundByLabel.result.matches).toHaveLength(1);
    expect(foundByLabel.result.matches[0]).toMatchObject({ doc: "text", id: "t0", from: 0, to: 3 });

    const foundByField = await run("edit.find", { lanes: ["shots"], field: "adjust.look", value: "teal-amber" });
    expect(foundByField.result.matches[0].id).toBe("s0");

    writeFileSync(
      join(dir, ".studio/metadata.json"),
      JSON.stringify({
        items: {
          shots: {
            s1: { qcStatus: "approved", label: "hero-beat" },
            "2": { qcStatus: "needs-fix" },
          },
        },
      }),
    );
    const foundByLaneMetaId = await run("edit.find", { lanes: ["shots"], field: "qcStatus", value: "approved" });
    expect(foundByLaneMetaId.result.matches).toHaveLength(1);
    expect(foundByLaneMetaId.result.matches[0].id).toBe("s1");

    const foundByLaneMetaIdx = await run("edit.find", { lanes: ["shots"], field: "qcStatus", value: "needs-fix" });
    expect(foundByLaneMetaIdx.result.matches).toHaveLength(1);
    expect(foundByLaneMetaIdx.result.matches[0].id).toBe("s2");

    for (const badSlot of ["__proto__", "constructor", "prototype", ".."]) {
      let slotErr = null;
      try {
        await run("edit.copy", { from: 0, to: 1, slot: badSlot });
      } catch (e) {
        slotErr = e;
      }
      expect(slotErr).toBeInstanceOf(UsageError);
    }

    let loneFromErr = null;
    try {
      await run("edit.find", { from: 1 });
    } catch (e) {
      loneFromErr = e;
    }
    expect(loneFromErr).toBeInstanceOf(UsageError);

    const stripped = await run("edit.removeAttributes", {
      lane: "sound",
      ids: ["b0"],
      attributes: ["filters", "reverb"],
    });
    expect(stripped.ok).toBe(true);
    expect(stripped.result.updated).toBe(1);
    const soundDoc = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    expect(soundDoc.beds[0].filters).toBeUndefined();
    expect(soundDoc.beds[0].reverb).toBeUndefined();

    const stripLight = await run("edit.removeAttributes", {
      lane: "lights",
      indices: [0],
      attributes: ["fog", "godrays"],
    });
    expect(stripLight.ok).toBe(true);

    const headDel = await run("edit.rippleDeleteHead", { lanes: ["sound", "markers"], at: 3, id: "b0" });
    expect(headDel.ok).toBe(true);
    expect(headDel.result.trimmedDuration).toBe(3);
    const soundAfterHead = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    expect(soundAfterHead.beds[0].from).toBe(0);
    expect(soundAfterHead.beds[0].to).toBe(5);
    expect(soundAfterHead.beds[0].start).toBe(4);
    expect(soundAfterHead.beds[1].from).toBe(7);

    const unusedDry = await run("edit.removeUnused", {});
    expect(unusedDry.ok).toBe(true);
    expect(unusedDry.result.applied).toBe(false);
    expect(unusedDry.result.unused.sounds).toContain("sound/sfx/orphan_clip.wav");
    expect(unusedDry.result.unused.luts.length).toBe(1);
    expect(unusedDry.result.unused.presets).toContain(".studio/presets/unused-preset.json");
    expect(unusedDry.result.unused.emptyTracks.length).toBeGreaterThanOrEqual(2);
    expect(existsSync(join(dir, "sound/sfx/orphan_clip.wav"))).toBe(true);

    const unusedFlagDry = await run("edit.removeUnused", { apply: true }, { dryRun: true });
    expect(unusedFlagDry.result.applied).toBe(false);
    expect(existsSync(join(dir, "sound/sfx/orphan_clip.wav"))).toBe(true);

    const unusedApply = await run("edit.removeUnused", { apply: true });
    expect(unusedApply.ok).toBe(true);
    expect(unusedApply.result.applied).toBe(true);
    expect(existsSync(join(dir, "sound/sfx/orphan_clip.wav"))).toBe(false);
    expect(existsSync(join(dir, "sound/sfx/used_bed.wav"))).toBe(true);

    writeFileSync(
      join(dir, "src/timeline/text.json"),
      JSON.stringify({
        preset: "zack-d-films",
        items: [{ id: "tx", kind: "text", track: 0, from: 2, to: 8, text: "Span" }],
      }),
    );
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({
        beds: [{ id: "bx", name: "used_bed", from: 0, to: 10, start: 0, gain: -12, fadeIn: 0, fadeOut: 0, rate: 2 }],
        sfx: [],
      }),
    );
    const crossHead = await run("edit.rippleDeleteHead", { lanes: ["text", "sound"], at: 4, id: "tx" });
    expect(crossHead.ok).toBe(true);
    const crossText = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
    expect(crossText.items[0]).toMatchObject({ id: "tx", from: 2, to: 6 });
    const crossAudio = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    expect(crossAudio.beds).toHaveLength(2);
    expect(crossAudio.beds[0]).toMatchObject({ id: "bx", from: 0, to: 2, start: 0 });
    expect(crossAudio.beds[1]).toMatchObject({ from: 2, to: 8, start: 8 });
  });
});

describe("R2 Enable, Montage, Speed Solver & Precision Trim (9 commands)", () => {
  test("clip.enable maps to each lane's runtime-honored field and supports toggling", async () => {
    const dir = makeRichFilm();
    const registry = await makeRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    expect((await run("clip.enable", { lane: "sound", id: "b0", enabled: false })).result.updated[0].field).toBe("muted");
    expect((await run("clip.enable", { lane: "cam", id: "c0", enabled: false })).result.updated[0].field).toBe("muted");
    expect((await run("clip.enable", { lane: "text", id: "t0", enabled: false })).result.updated[0].field).toBe("hidden");
    expect((await run("clip.enable", { lane: "adjustment", id: "a0", enabled: false })).result.updated[0].field).toBe("grade.enabled");
    expect((await run("clip.enable", { lane: "lights", id: "l0", enabled: false })).result.updated[0].field).toBe("enabled");
    expect((await run("clip.enable", { lane: "shots", id: "s1", enabled: false })).result.updated[0].field).toBe("enabled");
    expect((await run("clip.enable", { lane: "timing", index: 0, enabled: false })).result.updated[0].field).toBe("enabled");

    expect(JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8")).beds[0].muted).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"))[0].muted).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8")).items[0].hidden).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/adjust.json"), "utf8")).items[0].grade.enabled).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/lights.json"), "utf8")).keys[0].enabled).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"))[1].enabled).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/timing.json"), "utf8")).velocity[0].enabled).toBe(false);

    const toggled = await run("clip.enable", { lane: "text", id: "t0" });
    expect(toggled.result.updated[0].enabled).toBe(true);
  });

  test("clip.automateToSequence, clip.speedDuration, clip.frameHold, timeline.{nudge,rateStretch,setTrack}, and trim.{to,nudge}", async () => {
    const dir = makeRichFilm();
    const registry = await makeRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const autoText = await run("clip.automateToSequence", {
      lane: "text",
      items: ["Beat A", "Beat B"],
      placement: "markers",
      stillDuration: 1.5,
      track: 2,
    });
    expect(autoText.ok).toBe(true);
    expect(autoText.result.spans).toEqual([
      { from: 2, to: 7 },
      { from: 7, to: 8.5 },
    ]);

    const autoShots = await run("clip.automateToSequence", {
      lane: "shots",
      items: [{ name: "B1" }, { name: "B2" }],
      placement: "beats",
      transition: { fx: "crossfade", len: 0.3 },
    });
    expect(autoShots.ok).toBe(true);
    expect(autoShots.result.count).toBe(2);

    const speedAudio = await run("clip.speedDuration", {
      lane: "sound",
      id: "b0",
      duration: 4,
      ripple: true,
      reverse: true,
      maintainPitch: true,
    });
    expect(speedAudio.ok).toBe(true);
    expect(speedAudio.result.rate).toBe(2);
    expect(speedAudio.result.reverse).toBe(true);
    expect(speedAudio.result.maintainPitch).toBe(true);

    const stretch = await run("timeline.rateStretch", {
      lane: "sound",
      id: "b0",
      edge: "out",
      to: 8,
      maintainPitch: false,
    });
    expect(stretch.ok).toBe(true);
    expect(stretch.result.rate).toBe(1);

    const speedTiming = await run("clip.speedDuration", {
      lane: "timing",
      from: 2,
      to: 6,
      duration: 2,
    });
    expect(speedTiming.ok).toBe(true);
    expect(speedTiming.result.rate).toBe(2);

    const hold = await run("clip.frameHold", {
      lanes: ["cam", "keys/0"],
      at: 1,
      duration: 2,
      ripple: true,
      marker: true,
    });
    expect(hold.ok).toBe(true);
    expect(hold.result.markerId).toBeTruthy();
    const camAfterHold = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
    expect(camAfterHold.some((k) => k.t === 1 && k.motion === "hold")).toBe(true);
    expect(camAfterHold.some((k) => k.t === 3)).toBe(true);
    const heroAfterHold = JSON.parse(readFileSync(join(dir, "src/timeline/hero.json"), "utf8"));
    expect(heroAfterHold.pos.at(-1).t).toBe(7);

    const setTrack = await run("timeline.setTrack", {
      doc: "sound",
      track: "bgm",
      lock: true,
      mute: true,
      solo: false,
      color: "#3b82f6",
    });
    expect(setTrack.ok).toBe(true);
    expect(setTrack.result.state).toMatchObject({ id: "bgm", lock: true, mute: true });

    const nudge = await run("timeline.nudge", {
      lanes: ["text"],
      ids: ["t0"],
      deltaFrames: 90,
      fps: 30,
    });
    expect(nudge.ok).toBe(true);
    expect(nudge.result.delta).toBe(3);
    expect(nudge.result.overwritten.length).toBe(1);
    expect(nudge.result.overwritten[0]).toMatchObject({ doc: "text", id: "t1" });

    const trimTo = await run("trim.to", {
      lane: "text",
      id: "t0",
      edge: "out",
      at: 8,
    });
    expect(trimTo.ok).toBe(true);
    expect(trimTo.result.overwritten.length).toBe(1);

    const trimNudge = await run("trim.nudge", {
      lane: "text",
      id: "t0",
      edge: "out",
      deltaFrames: 30,
      fps: 30,
    });
    expect(trimNudge.ok).toBe(true);
    expect(trimNudge.result.to).toBe(9);
    expect(trimNudge.result.overwritten.length).toBe(1);
  });
});

describe("R2 Sequence Hygiene & Rescaling (8 commands)", () => {
  test("throughEdits, joinThroughEdits, duplicateFrames, deleteTracks, applyDefaultTransitions, simplify, settings, makeSubsequence", async () => {
    const dir = makeRichFilm();
    const outSub = join(dir, "renders/subsequence");
    const registry = await makeRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const dup = await run("sequence.duplicateFrames", { lanes: ["sound", "text"] });
    expect(dup.ok).toBe(true);
    expect(dup.result.duplicates.some((d) => d.doc === "sound")).toBe(true);
    expect(dup.result.duplicates.some((d) => d.doc === "text")).toBe(true);

    const razor = await run("edit.razor", { at: 4, lanes: ["sound", "shots"] });
    expect(razor.ok).toBe(true);
    const through = await run("sequence.throughEdits", { lanes: ["sound", "shots"] });
    expect(through.ok).toBe(true);
    expect(through.result.count).toBeGreaterThanOrEqual(2);

    const joined = await run("sequence.joinThroughEdits", { lanes: ["sound", "shots"], all: true });
    expect(joined.ok).toBe(true);
    expect(joined.result.joinedCount).toBeGreaterThanOrEqual(2);
    expect((await run("sequence.throughEdits", { lanes: ["sound", "shots"] })).result.count).toBe(0);

    writeFileSync(
      join(dir, ".studio/defaults.json"),
      JSON.stringify({ fx: "wipe", len: 0.5, audioFadeIn: 0.2, audioFadeOut: 0.3 }),
    );
    const appliedTrans = await run("sequence.applyDefaultTransitions", {
      lanes: ["shots", "sound", "text"],
    });
    expect(appliedTrans.ok).toBe(true);
    expect(appliedTrans.result.appliedCount).toBeGreaterThan(0);
    const shotsAfterTrans = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shotsAfterTrans[1].transition.fx).toBe("wipe");

    const delEmpty = await run("sequence.deleteTracks", { doc: "sound", tracks: "empty" });
    expect(delEmpty.ok).toBe(true);
    expect(delEmpty.result.deletedTracks).toEqual(["unused_tr"]);

    await run("clip.enable", { lane: "text", id: "t1", enabled: false });
    const simp = await run("sequence.simplify", {
      removeDisabled: true,
      removeEmptyTracks: true,
      compactTracks: true,
    });
    expect(simp.ok).toBe(true);
    expect(simp.result.stats.removedDisabled).toBe(1);

    const drySettings = await run(
      "sequence.settings",
      { ratio: "9:16", scaleMotion: true },
      { dryRun: true },
    );
    expect(drySettings.ok).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))["live-studio"].ratio).toBe("16:9");

    const settings = await run("sequence.settings", { ratio: "9:16", fps: 60, scaleMotion: true });
    expect(settings.ok).toBe(true);
    expect(settings.result.after).toEqual({ ratio: "9:16", width: 1080, height: 1920, fps: 60 });
    expect(settings.result.scaleFactor).toBeCloseTo(1080 / 1920, 4);
    const textRescaled = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
    expect(textRescaled.items[0].size).toBeCloseTo(64 * (1080 / 1920), 2);
    const openRescaled = JSON.parse(readFileSync(join(dir, "src/timeline/openfilm.json"), "utf8"));
    expect(openRescaled.items[0].size).toBeCloseTo(1080 / 1920, 3);

    const escapedSub = await run("sequence.makeSubsequence", {
      from: 0,
      to: 2,
      outDir: "../escaped-subsequence",
    });
    expect(escapedSub.ok).toBe(false);

    const drySub = await run(
      "sequence.makeSubsequence",
      { from: 2, to: 10, outDir: "renders/subsequence" },
      { dryRun: true },
    );
    expect(drySub.ok).toBe(true);
    expect(existsSync(outSub)).toBe(false);

    const sub = await run("sequence.makeSubsequence", {
      from: 2,
      to: 10,
      outDir: "renders/subsequence",
    });
    expect(sub.ok).toBe(true);
    expect(sub.result.duration).toBe(8);
    expect(existsSync(join(outSub, "package.json"))).toBe(true);
    expect(existsSync(join(outSub, "src/timeline/shots.json"))).toBe(true);
    const subShots = JSON.parse(readFileSync(join(outSub, "src/timeline/shots.json"), "utf8"));
    expect(subShots[0].t).toBe(0);
    expect(subShots[1].t).toBe(4);
  });
});
