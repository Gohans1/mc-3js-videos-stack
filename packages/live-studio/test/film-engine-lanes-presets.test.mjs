import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-lanes-presets-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-lanes-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
        keyFiles: {
          "src/timeline/face.json": "face",
          "src/timeline/steve.json": "steve",
          "src/timeline/placed.json": "placed",
        },
        requiredKeyRows: {
          face: [["steve"]],
          steve: [["moves"]],
        },
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 20, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(join(dir, "src/timeline/cam.json"), JSON.stringify([{ id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 }]));
  writeFileSync(join(dir, "src/timeline/shots.json"), JSON.stringify([{ id: "s0", t: 0, name: "Shot 1" }]));
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(join(dir, "src/timeline/text.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({
      target: [0, 1, 0],
      keys: [{ id: "lk0", t: 0, preset: "studio-three-point", practicals: [] }],
    }),
  );
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [{ id: "b0", name: "music", from: 0, to: 10, gain: -12, fadeIn: 0, fadeOut: 0, gainKeys: [{ t: 0, gain: -18 }, { t: 2, gain: -6 }] }],
      sfx: [],
    }),
  );
  writeFileSync(join(dir, "src/timeline/face.json"), JSON.stringify({ steve: [{ t: 0, face: null, k: 1, blend: 0 }] }));
  writeFileSync(join(dir, "src/timeline/steve.json"), JSON.stringify({ moves: [{ t: 0, at: [0, 0, 0], pose: "stand" }] }));
  writeFileSync(
    join(dir, "src/timeline/placed.json"),
    JSON.stringify({ torch: { what: "block:minecraft:torch", keys: [{ t: 0, at: [1, 1, 1] }] } }),
  );
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        {
          id: "l1",
          s: 0.2,
          e: 4.0,
          text: "One two three four five six seven eight nine ten",
          words: [
            { w: "One", s: 0.2, e: 0.5 },
            { w: "two", s: 0.5, e: 0.8 },
            { w: "three", s: 0.8, e: 1.1 },
            { w: "four", s: 1.1, e: 1.4 },
            { w: "five", s: 1.4, e: 1.7 },
            { w: "six", s: 1.7, e: 2.0 },
            { w: "seven", s: 2.0, e: 2.4 },
            { w: "eight", s: 2.4, e: 2.8 },
            { w: "nine", s: 2.8, e: 3.3 },
            { w: "ten.", s: 3.3, e: 3.9 },
          ],
        },
      ],
    }),
  );
  return dir;
};

test("text.fromVoice creates contiguous half-open [from, to) captions with prev.to === next.from, plus SRT and style commands", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    expect((await run("text.defaults.set", { preset: "default", defaults: { size: 54, y: 0.78 } })).ok).toBe(true);
    const fv = await run("text.fromVoice", { maxWords: 4, maxCharsPerLine: 24 });
    expect(fv.ok).toBe(true);
    expect(fv.result.items.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < fv.result.items.length; i++) {
      expect(fv.result.items[i].from).toBe(fv.result.items[i - 1].to);
    }
    expect(fv.result.items.at(-1).text).not.toMatch(/[.,;!?]/);

    expect((await run("text.safeArea.set", { safeArea: { left: 0.08, right: 0.08, bottom: 0.1 } })).ok).toBe(true);
    expect((await run("text.edit", { index: 0, preset: null, color: "#ffd700" })).ok).toBe(true);
    expect((await run("text.style.copy", { fromIndex: 0, toIndices: [1] })).ok).toBe(true);
    const listed = await run("text.list", {});
    expect(listed.result.items[1].color).toBe("#ffd700");

    const moved = await run("text.move", { index: 0, to: 9.5 });
    expect(moved.ok).toBe(true);
    expect(moved.result.from).toBe(9.5);
    expect(moved.result.item.from).toBe(9.5);

    const drySrt = await registry.execute(
      "text.exportSrt",
      { file: "renders/dry-captions.srt" },
      await createEngineContext({ projectDir: dir, offline: true, dryRun: true }),
    );
    expect(drySrt.ok).toBe(true);
    expect(existsSync(join(dir, "renders/dry-captions.srt"))).toBe(false);

    await run("text.add", {
      id: "punct-sub",
      from: 7.0,
      to: 8.5,
      text: "Wait, really?! -40C.",
      preset: "default",
    });
    const srtRes = await run("text.exportSrt", { file: "renders/captions.srt" });
    expect(srtRes.ok).toBe(true);
    expect(existsSync(join(dir, "renders/captions.srt"))).toBe(true);
    expect(srtRes.result.srt).toContain("Wait really -40C");
    expect(srtRes.result.srt).not.toContain("Wait, really?!");

    const impRes = await run("text.importSrt", {
      srt: "1\n00:00:00,000 --> 00:00:01,000\nHello, world!\n\n2\n00:00:01,000 --> 00:00:02,000\n...\n",
      track: 1,
    });
    expect(impRes.ok).toBe(true);
    expect(impRes.result.imported).toBe(1);
    const track1 = (await run("text.list", { track: 1 })).result.items;
    expect(track1.map((it) => it.text)).toEqual(["Hello world"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lights.*, adjust.*, and keys.* manage nested lighting, grades, face/steve/placed keyFiles", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    expect((await run("lights.preset", { index: 0, preset: "golden-hour", applyState: true })).ok).toBe(true);
    expect((await run("lights.practical.add", { keyIndex: 0, id: "lamp1", name: "Lamp", kind: "point", practicalAt: [1, 2, 1], color: "#ffaa55", intensity: 10, distance: 8, decay: 1 })).ok).toBe(true);
    expect((await run("lights.practical.edit", { keyIndex: 0, practicalId: "lamp1", intensity: 22 })).ok).toBe(true);
    expect((await run("lights.fog.set", { keyIndex: 0, mode: "exp2", density: 0.03, color: "#112233" })).ok).toBe(true);
    const worldSet = await run("lights.world.set", {
      keyIndex: 0,
      ambientIntensity: 0.45,
      environmentIntensity: 0.7,
    });
    expect(worldSet.ok).toBe(true);
    expect(worldSet.result.world.environmentIntensity).toBe(0.7);
    expect((await run("lights.godrays.set", { keyIndex: 0, enabled: true, weight: 1.2 })).ok).toBe(true);
    expect((await run("lights.practical.remove", { keyIndex: 0, practicalId: "lamp1" })).ok).toBe(true);
    const areaAdded = await run("lights.practical.add", {
      keyIndex: 0,
      id: "panel1",
      name: "Office Panel",
      kind: "area",
      practicalAt: [0, 2.9, 0],
      target: [0, 0, 0],
      color: "#fff4e6",
      intensity: 4,
      width: 2.4,
      height: 1.2,
    });
    expect(areaAdded.ok).toBe(true);
    expect(areaAdded.result.practical.kind).toBe("area");
    expect(areaAdded.result.practical.width).toBe(2.4);
    expect(areaAdded.result.practical.height).toBe(1.2);
    const areaEdited = await run("lights.practical.edit", {
      keyIndex: 0,
      practicalId: "panel1",
      width: 3.0,
      height: 1.5,
    });
    expect(areaEdited.ok).toBe(true);
    expect(areaEdited.result.practical.width).toBe(3.0);
    expect(areaEdited.result.practical.height).toBe(1.5);
    const expEdited = await run("lights.edit", { index: 0, exposure: 0.72 });
    expect(expEdited.ok).toBe(true);
    expect(expEdited.result.key.exposure).toBe(0.72);
    expect((await run("lights.practical.remove", { keyIndex: 0, practicalId: "panel1" })).ok).toBe(true);

    const adjAdd = await run("adjust.add", { name: "Main Grade", from: 0, to: 10, basic: { contrast: 12 } });
    expect(adjAdd.ok).toBe(true);
    expect((await run("adjust.preset.apply", { id: adjAdd.result.id, look: "noir-slate" })).ok).toBe(true);
    expect((await run("adjust.edit", { id: adjAdd.result.id, basic: { clarity: 15 } })).ok).toBe(true);

    expect((await run("keys.add", { doc: "face", actor: "steve", t: 2.5, key: { face: "smile", k: 1, blend: 0.2 } })).ok).toBe(true);
    const fEdit = await run("keys.edit", { doc: "face", actor: "steve", at: 2.5, patch: { blend: 0.8 } });
    expect(fEdit.ok).toBe(true);
    expect(fEdit.result.key.blend).toBe(0.8);
    expect((await run("keys.add", { doc: "steve", row: "moves", t: 2.0, key: { at: [1, 0, 1], pose: "walk" }, extra: { customStep: "left" } })).ok).toBe(true);
    const sEdit = await run("keys.edit", { doc: "steve", row: "moves", at: 2.0, patch: { pose: "run" } });
    expect(sEdit.ok).toBe(true);
    expect(sEdit.result.key.customStep).toBe("left");
    expect((await run("keys.move", { doc: "face", actor: "steve", index: 1, to: 3.0 })).ok).toBe(true);
    expect((await run("keys.shift", { doc: "face", actor: "steve", delta: 0.5, from: 2.0 })).ok).toBe(true);
    expect((await run("keys.inspect", { doc: "face", at: 4.0 })).ok).toBe(true);
    expect((await run("keys.add", { doc: "placed", row: "torch.keys", t: 3, key: { at: [2, 1, 1] } })).ok).toBe(true);
    expect((await run("keys.delete", { doc: "face", actor: "steve", index: 1 })).ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("markers.* and markers.exportCsv formula-injection protection + presets.* retiming and additive merging", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const mAdd = await run("markers.add", {
      t: 2,
      to: 5,
      kind: "chapter",
      color: "amber",
      name: " =SUM(1+1)",
      comment: "  +cmd|'/C calc'!A0",
      author: "AI",
      url: "https://example.com",
    });
    expect(mAdd.ok).toBe(true);
    expect((await run("markers.ripple", { at: 1, delta: 1.5 })).ok).toBe(true);

    const dryCsv = await registry.execute(
      "markers.exportCsv",
      { file: "renders/dry-markers.csv" },
      await createEngineContext({ projectDir: dir, offline: true, dryRun: true }),
    );
    expect(dryCsv.ok).toBe(true);
    expect(existsSync(join(dir, "renders/dry-markers.csv"))).toBe(false);

    const csvRes = await run("markers.exportCsv", { file: "renders/markers.csv" });
    expect(csvRes.ok).toBe(true);
    expect(csvRes.result.csv).toContain("' =SUM(1+1)");
    expect(csvRes.result.csv).toContain("'  +cmd|'/C calc'!A0");

    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({
        beds: [
          {
            id: "b0",
            name: "music",
            from: 5,
            to: 15,
            gain: -12,
            fadeIn: 0,
            fadeOut: 0,
            gainKeys: [{ t: 1, gain: -18 }, { t: 3, gain: -6 }],
          },
        ],
        sfx: [],
      }),
    );

    const dryPresetSave = await registry.execute(
      "presets.save",
      { name: "dry-preset", kind: "audio", dir: "custom-dry-presets", from: 5, to: 15, indices: [0] },
      await createEngineContext({ projectDir: dir, offline: true, dryRun: true }),
    );
    expect(dryPresetSave.ok).toBe(true);
    expect(existsSync(join(dir, "custom-dry-presets"))).toBe(false);

    const pSave = await run("presets.save", {
      name: "fade-in-bed",
      kind: "audio",
      from: 5,
      to: 15,
      indices: [0],
    });
    expect(pSave.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/presets/audio/fade-in-bed.json"))).toBe(true);

    const soundBefore = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    soundBefore.beds[0].gainKeys = [{ t: 9, gain: -24 }];
    writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify(soundBefore));

    const pApply = await run("presets.apply", {
      name: "fade-in-bed",
      kind: "audio",
      targetId: "b0",
      retime: "anchorIn",
      additive: true,
    });
    expect(pApply.ok).toBe(true);
    const soundAfter = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    expect(soundAfter.beds[0].gainKeys).toEqual([
      { t: 1, gain: -18 },
      { t: 3, gain: -6 },
      { t: 9, gain: -24 },
    ]);

    expect((await run("presets.list", { kind: "audio" })).result.count).toBe(1);
    expect((await run("presets.delete", { name: "fade-in-bed", kind: "audio" })).ok).toBe(true);

    const ofAdd = await run("openfilm.add", {
      asset: "overlays/callout",
      from: 1,
      to: 4,
      track: 0,
      opacity: 0.9,
      blend: "screen",
    });
    expect(ofAdd.ok).toBe(true);
    expect((await run("openfilm.edit", { id: ofAdd.result.id, opacity: 0.5 })).result.item.opacity).toBe(0.5);
    expect((await run("openfilm.move", { id: ofAdd.result.id, to: 3 })).result.item.to).toBe(6);
    expect((await run("openfilm.list", {})).result.count).toBe(1);
    expect((await run("openfilm.remove", { id: ofAdd.result.id })).result.removed).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
