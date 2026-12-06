import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { registerR2MarkersProjectCommands } from "../src/film-engine/r2-markers-project.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTestRegistry = async () => {
  const registry = await buildFilmRegistry();
  registerR2MarkersProjectCommands(registry);
  return registry;
};

const writePulseWav = (filePath, { durationS = 3, sampleRate = 8000, pulseTimes = [0.5, 1.5, 2.5] } = {}) => {
  const frames = Math.round(durationS * sampleRate);
  const pcm = new Int16Array(frames);
  for (const pt of pulseTimes) {
    const start = Math.round(pt * sampleRate);
    for (let i = 0; i < Math.round(0.08 * sampleRate) && start + i < frames; i++) {
      pcm[start + i] = Math.round(28000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate));
    }
  }
  const dataBytes = frames * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) buf.writeInt16LE(pcm[i], 44 + i * 2);
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, buf);
};

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-r2-proj-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "assets/public/studio-luts"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-r2-proj",
      "live-studio": {
        ratio: "16:9",
        sfx: "sound/sfx",
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        openfilmTimeline: "src/timeline/openfilm.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
        keyFiles: {
          "src/timeline/face.json": "face",
        },
        requiredKeyRows: {
          face: [["steve"]],
        },
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      end: 12,
      voice: { edits: {}, warp: [] },
      beats: { hit1: { title: "Hit 1", at: 2.5, dur: 0.2, kind: "sound", sounds: [] } },
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], mm: 35 },
      { id: "c1", t: 5, p: [2, 2, 5], l: [0, 1, 0], mm: 50 },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "s0", t: 0, name: "Intro", camera: { look: "target" } },
      { id: "s1", t: 4, name: "Reveal", camera: { look: "tangent" } },
      { id: "s2", t: 8, name: "Outro" },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({ preset: "zack-d-films", items: [{ id: "tx0", kind: "text", from: 1, to: 6, text: "Hello" }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ id: "lk0", t: 0, preset: "golden-hour" }] }),
  );
  const lutHash = "a".repeat(64);
  writeFileSync(
    join(dir, "assets/public/studio-luts", `${lutHash}.cube`),
    "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n",
  );
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({
      items: [
        {
          id: "adj0",
          name: "Warm",
          from: 2,
          to: 7,
          track: 0,
          grade: { look: "docu-clean", lut: { name: "Warm", url: `/studio-luts/${lutHash}.cube` } },
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "assets/public/card.html"),
    "<!doctype html><body>card</body>",
  );
  writeFileSync(
    join(dir, "src/timeline/openfilm.json"),
    JSON.stringify({ items: [{ id: "of0", asset: "/card.html", from: 3, to: 6 }] }),
  );
  writePulseWav(join(dir, "sound/sfx/beat_track.wav"));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [{ id: "b0", name: "beat_track", from: 1, to: 9, gain: -12, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    }),
  );
  writeFileSync(join(dir, "src/timeline/markers.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/face.json"),
    JSON.stringify({ steve: [{ t: 0, face: null, k: 1, blend: 0 }, { t: 5, face: "smile", k: 1, blend: 1 }] }),
  );
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        {
          s: 0.2,
          e: 5.5,
          words: [
            { w: "Hello", s: 0.2, e: 0.6 },
            { w: "world", s: 1.5, e: 2.0 },
            { w: "reveal", s: 4.5, e: 5.2 },
          ],
        },
      ],
    }),
  );
  return dir;
};

test("smart markers: markSelection, fromShots, fromBeats, fromPauses + markers.list filters", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const ms = await run("markers.markSelection", {
      lane: "shots",
      indices: [0, 1],
      name: "Act 1",
      color: "cyan",
      kind: "segmentation",
    });
    expect(ms.ok).toBe(true);
    expect(ms.result.markers[0].t).toBe(0);
    expect(ms.result.markers[0].duration).toBe(8);

    const fsRes = await run("markers.fromShots", { color: "blue", kind: "chapter" });
    expect(fsRes.ok).toBe(true);
    expect(fsRes.result.created).toBe(3);

    const fbFile = await run("markers.fromBeats", { audioPath: "sound/sfx/beat_track.wav", replace: true });
    expect(fbFile.ok).toBe(true);
    expect(fbFile.result.created).toBeGreaterThanOrEqual(2);

    const fbEdit = await run("markers.fromBeats", { source: "edit", replace: false });
    expect(fbEdit.ok).toBe(true);

    const fp = await run("markers.fromPauses", { minPause: 0.5 });
    expect(fp.ok).toBe(true);
    expect(fp.result.created).toBe(2);

    const filtered = await run("markers.list", { kind: "chapter", color: "blue" });
    expect(filtered.ok).toBe(true);
    expect(filtered.result.count).toBe(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("project.notes, metadata, colors, shotlist, exportBundle, and project.template.*", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const dryNote = await run("project.notes.set", { bible: "Keep Steve centered", section: "continuity", text: "Torch in left hand" }, { dryRun: true });
    expect(dryNote.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/project-notes.json"))).toBe(false);

    expect((await run("project.notes.set", { bible: "Keep Steve centered", section: "continuity", text: "Torch in left hand" })).ok).toBe(true);
    const gotNotes = await run("project.notes.get", { section: "continuity" });
    expect(gotNotes.result.content).toBe("Torch in left hand");

    expect((await run("metadata.set", { mood: "tense" })).ok).toBe(true);
    expect((await run("metadata.set", { lane: "shots", id: "s1", scene: "1", shot: "B", take: "2", qcStatus: "approved" })).ok).toBe(true);
    expect((await run("metadata.get", { lane: "shots", id: "s1", key: "qcStatus" })).result.data).toBe("approved");

    const listRes = await run("project.shotlist", {});
    expect(listRes.ok).toBe(true);
    expect(listRes.result.count).toBe(3);
    expect(listRes.result.shots[1].metadata.qcStatus).toBe("approved");
    expect(listRes.result.shots[1].dialogue).toContain("reveal");

    expect((await run("colors.set", { name: "HeroBlue", hex: "#38f" })).result.swatch.hex).toBe("#3388FF");
    expect((await run("colors.list", {})).result.count).toBe(1);
    expect((await run("colors.remove", { name: "HeroBlue" })).result.count).toBe(0);

    for (let i = 0; i < 64; i++) {
      expect((await run("colors.set", { name: `C${i}`, hex: "#112233" })).ok).toBe(true);
    }
    const overLimit = await run("colors.set", { name: "C65", hex: "#445566" });
    expect(overLimit.ok).toBe(false);
    expect(overLimit.code).toBe("LIMIT_EXCEEDED");

    const dryBundle = await run("project.exportBundle", { outDir: "bundles/dry-clip", from: 2, to: 7 }, { dryRun: true });
    expect(dryBundle.ok).toBe(true);
    expect(existsSync(join(dir, "bundles/dry-clip"))).toBe(false);

    const bundle = await run("project.exportBundle", { outDir: "bundles/mini", from: 2, to: 7 });
    expect(bundle.ok).toBe(true);
    expect(bundle.result.duration).toBe(5);
    expect(existsSync(join(dir, "bundles/mini/src/timeline/face.json"))).toBe(true);
    expect(existsSync(join(dir, "bundles/mini/sound/sfx/beat_track.wav"))).toBe(true);
    expect(existsSync(join(dir, "bundles/mini/assets/public/card.html"))).toBe(true);
    const miniAdj = JSON.parse(readFileSync(join(dir, "bundles/mini/src/timeline/adjust.json"), "utf8"));
    expect(miniAdj.items[0].from).toBe(0);
    expect(miniAdj.items[0].to).toBe(5);

    const badBundle = await run("project.exportBundle", { outDir: "../escape", from: 0, to: 2 });
    expect(badBundle.ok).toBe(false);

    const dryTpl = await run("project.template.save", { name: "doc-skel" }, { dryRun: true });
    expect(dryTpl.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/templates/doc-skel.json"))).toBe(false);

    expect((await run("project.template.save", { name: "doc-skel" })).ok).toBe(true);
    expect((await run("project.template.list", {})).result.count).toBe(1);
    expect((await run("project.template.apply", { name: "doc-skel", docs: ["text"] })).ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("presets.export/import/rename + export.resolve + export.presets.*", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    expect((await run("presets.save", { name: "cap-span", kind: "text", from: 1, to: 6 })).ok).toBe(true);

    const dryExport = await run("presets.export", { name: "cap-span", kind: "text", out: "exports/cap-dry.json" }, { dryRun: true });
    expect(dryExport.ok).toBe(true);
    expect(existsSync(join(dir, "exports/cap-dry.json"))).toBe(false);

    expect((await run("presets.export", { name: "cap-span", kind: "text", out: "exports/cap.json" })).ok).toBe(true);
    expect((await run("presets.import", { file: "exports/cap.json", name: "cap-imported" })).ok).toBe(true);
    expect((await run("presets.rename", { kind: "text", from: "cap-imported", to: "cap-renamed" })).ok).toBe(true);
    expect(existsSync(join(dir, ".studio/presets/text/cap-renamed.json"))).toBe(true);

    const expectRejects = async (promise, match) => {
      let err = null;
      try {
        await promise;
      } catch (e) {
        err = e;
      }
      expect(err).toBeTruthy();
      if (match) expect(String(err?.message ?? "")).toMatch(match);
    };

    writeFileSync(join(dir, "exports/evil.json"), '{"preset":{"name":"bad","kind":"text","data":{"__proto__":{"x":1}}}}');
    await expectRejects(run("presets.import", { file: "exports/evil.json" }), /Forbidden key/);

    const resolveCtx = await createEngineContext({ projectDir: dir, offline: true });
    const resolved = await registry.execute(
      "export.resolve",
      { preset: "yt-shorts-1080", from: 1, to: 7 },
      resolveCtx,
    );
    const t0 = performance.now();
    const resolvedWarm = await registry.execute(
      "export.resolve",
      { preset: "yt-shorts-1080", from: 1, to: 7 },
      resolveCtx,
    );
    const dt = performance.now() - t0;
    expect(resolved.ok).toBe(true);
    expect(resolvedWarm.ok).toBe(true);
    expect(dt).toBeLessThan(500);
    expect(resolved.result.width).toBe(1080);
    expect(resolved.result.height).toBe(1920);
    expect(resolved.result.fps).toBe(30);
    expect(resolved.result.ratio).toBe("9:16");
    expect(resolved.result.sceneDuration).toBe(12);
    expect(resolved.result.heardDuration).toBe(12);
    expect(resolved.result.totalFrames).toBe(360);
    expect(resolved.result.range.frames).toBe(180);
    expect(resolved.result.chunkCount).toBe(1);

    const dryEpSave = await run("export.presets.save", { name: "custom-1080", res: 1080, fps: 60 }, { dryRun: true });
    expect(dryEpSave.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/export-presets.json"))).toBe(false);

    expect((await run("export.presets.save", { name: "custom-1080", res: 1080, fps: 60 })).ok).toBe(true);
    expect((await run("export.presets.get", { name: "custom-1080" })).result.fps).toBe(60);
    expect((await run("export.presets.list", {})).result.custom).toHaveLength(1);
    expect((await run("export.presets.delete", { name: "custom-1080" })).ok).toBe(true);
    expect((await run("export.presets.delete", { name: "yt-shorts-1080" })).ok).toBe(false);

    for (const bad of ["constructor", "__proto__", "prototype"]) {
      await expectRejects(run("project.notes.set", { section: bad, text: "x" }));
      await expectRejects(run("project.notes.get", { section: bad }));
      await expectRejects(run("metadata.set", { lane: "shots", id: bad, mood: "dark" }));
      await expectRejects(run("metadata.get", { key: bad }));
      await expectRejects(run("metadata.get", { lane: "shots", id: bad }));
      await expectRejects(run("metadata.get", { lane: "shots", id: "s1", key: bad }));
      await expectRejects(run("export.presets.save", { name: bad, res: 1080, fps: 30 }));
      await expectRejects(run("export.presets.get", { name: bad }));
      await expectRejects(run("presets.rename", { kind: "cam", from: "a", to: bad }));
      await expectRejects(run("project.template.save", { name: bad }));
    }
    for (const dot of [".", ".."]) {
      await expectRejects(run("export.presets.save", { name: dot, res: 1080, fps: 30 }));
      await expectRejects(run("project.template.save", { name: dot }));
      await expectRejects(
        run("presets.export", { kind: "cam", name: dot, out: ".studio/tmp.json" }),
      );
    }

    expect((await run("project.notes.set", { section: "tone", text: "crisp" })).ok).toBe(true);
    expect((await run("project.notes.get", { section: "tone" })).result.content).toBe("crisp");
    expect((await run("metadata.set", { lane: "shots", id: "s1", mood: "noir" })).ok).toBe(true);
    expect((await run("metadata.get", { lane: "shots", id: "s1", key: "mood" })).result.data).toBe("noir");

    const invalidBounds = [
      { name: "bad-res-zero", res: 0 },
      { name: "bad-res-neg", res: -720 },
      { name: "bad-fps-zero", fps: 0 },
      { name: "bad-chunk-neg", chunkSec: -1 },
      { name: "bad-samples-zero", samples: 0 },
      { name: "bad-samples-float", samples: 1.5 },
      { name: "bad-crf-neg", crf: -1 },
      { name: "bad-crf-high", crf: 52 },
    ];
    for (const bad of invalidBounds) {
      await expectRejects(run("export.presets.save", bad));
    }
    await expectRejects(run("export.resolve", { samples: 0 }));
    expect((await run("export.presets.list", {})).result.custom).toHaveLength(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
