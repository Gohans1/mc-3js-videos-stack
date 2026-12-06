import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileLayerTiming } from "../../packages/live-studio/src/layer-timing.mjs";
import { LINKAGE_DEFAULTS, recordLinkage } from "../../packages/live-studio/src/linkage.mjs";
import { mapTimeline } from "../../packages/live-studio/src/timing-data.mjs";

const root = mkdtempSync(join(tmpdir(), "mc-asset-cli-"));
mkdirSync(join(root, "src/timeline"), { recursive: true });
writeFileSync(join(root, "src/scene.ts"), "");
const conf = {
  shotsTimeline: "src/timeline/shots.json",
  textTimeline: "src/timeline/text.json",
  adjustmentTimeline: "src/timeline/adjust.json",
  soundTimeline: "src/timeline/audio.json",
  timingTimeline: "src/timeline/timing.json",
  sfx: "sound/sfx",
};
writeFileSync(join(root, "package.json"), JSON.stringify({ "live-studio": conf }));
writeFileSync(join(root, "src/edit.json"), JSON.stringify({ end: 20 }));
writeFileSync(join(root, conf.shotsTimeline), JSON.stringify([{ t: 0 }, { t: 5 }, { t: 10 }]));
writeFileSync(join(root, conf.timingTimeline), JSON.stringify({ speeds: [{ from: 0, to: 20, rate: 2 }] }));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = (...args) =>
  Bun.spawnSync([process.execPath, "scripts/asset.mjs", ...args], {
    cwd: join(import.meta.dir, "../.."),
    timeout: 15000,
  });
const json = (...args) => {
  const r = run(...args);
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  return JSON.parse(r.stdout.toString());
};
const wave = (film, name, seconds) => {
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  const size = Math.round(48000 * seconds) * 2,
    data = Buffer.alloc(44 + size);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(48000, 24);
  data.writeUInt32LE(96000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(size, 40);
  writeFileSync(join(film, `sound/sfx/${name}.wav`), data);
};

test("asset CLI maps heard seconds across text, adjustments, transitions, overlays, and beds", () => {
  const grade = json("use", "filter/teal-amber", "--film", root, "--from", "1", "--to", "3");
  expect(grade.target).toMatch(/^adjustment:/);

  const text = json("use", "text/in/fade", "--film", root, "--from", "2", "--to", "4", "--props", JSON.stringify({ text: "Hello", custom: "kept" }));
  const edited = json("edit", text.target, "--film", root, "--props", JSON.stringify({ from: 3, to: 5, text: "New" }));
  expect(edited.data.items[0]).toMatchObject({ from: 3, to: 5, text: "New", custom: "kept" });

  json("use", "transition/dissolve", "--film", root, "--shot", "1");
  expect(JSON.parse(readFileSync(join(root, conf.shotsTimeline), "utf8"))[1].transition.len).toBeCloseTo(1);

  const overlay = json("use", "of-effects-snow", "--film", root, "--from", "1", "--to", "2");
  json("remove", overlay.target, "--film", root);
  expect(json("timeline", "--film", root, "--lane", "effects").data.items).toEqual([]);

  wave(root, "music", 1);
  writeFileSync(join(root, "sound/sfx/SOURCES.json"), JSON.stringify({ music: { kind: "bgm" } }));
  const bed = json("use", "sound/music", "--film", root, "--from", "1", "--to", "3", "--props", '{"fadeIn":0.1}');
  expect(bed.item.fadeIn).toBeCloseTo(0.1);
  json("remove", bed.target, "--film", root);
  expect(json("validate", "--film", root).valid).toBe(true);
});

test("audio lane preserves independent narration vs held SFX clocks and speed-boundary fadeOut", () => {
  const film = mkdtempSync(join(tmpdir(), "mc-asset-clocks-"));
  try {
    mkdirSync(join(film, "src/timeline"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
    writeFileSync(join(film, "src/edit.json"), JSON.stringify({ end: 20 }));
    wave(film, "hit", 1);
    wave(film, "long", 10);

    const freezeTiming = { freezes: [{ at: 2, duration: 3 }] };
    recordLinkage(freezeTiming, {}, freezeTiming, true, { ...LINKAGE_DEFAULTS, voice: false });
    writeFileSync(join(film, conf.timingTimeline), JSON.stringify(freezeTiming));
    writeFileSync(
      join(film, conf.soundTimeline),
      JSON.stringify({ narration: "voice", beds: [], sfx: [{ name: "voice", at: 5, length: 1, gain: 0 }, { name: "hit", at: 5, length: 1, gain: 0 }] }),
    );
    expect(json("timeline", "--film", film, "--lane", "audio").data.sfx.map((it) => it.at)).toEqual([5, 8]);
    expect(run("use", "sound/hit", "--film", film, "--from", "3").exitCode).not.toBe(0);

    writeFileSync(join(film, conf.timingTimeline), JSON.stringify({ speeds: [{ from: 0, to: 10, rate: 2 }] }));
    writeFileSync(join(film, conf.soundTimeline), JSON.stringify({ beds: [], sfx: [{ name: "long", at: 4, gain: 0, fadeOut: 1 }] }));
    const view = json("timeline", "--film", film, "--lane", "audio");
    expect(view.data.sfx[0]).toMatchObject({ at: 2, length: 7, fadeOut: 1 });
    json("edit", view.targets[0], "--film", film, "--props", '{"fadeOut":2}');
    const raw = JSON.parse(readFileSync(join(film, conf.soundTimeline), "utf8")).sfx[0];
    expect([raw.fadeOut, raw.length]).toEqual([2, undefined]);
  } finally {
    rmSync(film, { recursive: true, force: true });
  }
});

test("code-defined scenes require explicit --duration before reading or mutating", () => {
  const film = mkdtempSync(join(tmpdir(), "mc-asset-code-duration-"));
  try {
    mkdirSync(join(film, "src/timeline"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "export const DURATION = 20;");
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
    writeFileSync(join(film, "src/edit.json"), "{}");
    const timing = { speeds: [{ from: 0, to: 20, rate: 2 }] };
    writeFileSync(join(film, conf.timingTimeline), JSON.stringify(timing));
    expect(run("use", "text/in/fade", "--film", film, "--from", "1", "--to", "3", "--props", '{"text":"Hello"}').exitCode).not.toBe(0);
    json("use", "text/in/fade", "--film", film, "--duration", "20", "--from", "1", "--to", "3", "--props", '{"text":"Hello"}');
    const raw = JSON.parse(readFileSync(join(film, conf.textTimeline), "utf8"));
    const actual = mapTimeline("text", raw, compileLayerTiming(timing, 20, "text"));
    expect(actual.items[0]).toMatchObject({ from: 1, to: 3 });
  } finally {
    rmSync(film, { recursive: true, force: true });
  }
});

test("audio use and edit support unlimited --try alternatives with validation and clearing", () => {
  const film = mkdtempSync(join(tmpdir(), "mc-asset-try-"));
  try {
    mkdirSync(join(film, "src/timeline"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
    writeFileSync(join(film, "src/edit.json"), JSON.stringify({ end: 20 }));
    writeFileSync(join(film, conf.soundTimeline), JSON.stringify({ beds: [], sfx: [] }));

    const names = Array.from({ length: 10 }, (_, idx) => `whoosh-${idx + 1}`);
    for (const n of names) wave(film, n, 0.8);

    const added = json(
      "use",
      `sound/${names[0]}`,
      "--film",
      film,
      "--from",
      "1.5",
      "--try",
      `${names[0]},${names.slice(1).join(",")},${names[2]}`,
    );
    expect(added.item.name).toBe("whoosh-1");
    expect(added.item.try).toEqual(names.slice(1));

    const bad = run(
      "use",
      `sound/${names[0]}`,
      "--film",
      film,
      "--from",
      "2.0",
      "--try",
      "does-not-exist",
    );
    expect(bad.exitCode).not.toBe(0);
    expect(bad.stderr.toString()).toContain("Unknown sound in try: does-not-exist");

    const edited = json("edit", added.target, "--film", film, "--try", "whoosh-5,whoosh-9");
    expect(edited.data.sfx[0].try).toEqual(["whoosh-5", "whoosh-9"]);

    const cleared = json("edit", added.target, "--film", film, "--try", "");
    expect(cleared.data.sfx[0].try).toBeUndefined();

    const wrongKind = run("edit", "effects:missing", "--film", film, "--try", "whoosh-2");
    expect(wrongKind.exitCode).toBe(2);
    expect(wrongKind.stderr.toString()).toContain("audio clips only");
  } finally {
    rmSync(film, { recursive: true, force: true });
  }
});
