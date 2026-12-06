import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openSound, wavInfo } from "../../packages/live-studio/src/sound.mjs";
import { buildAudio } from "../openfilm/audio.mjs";
import { assetEntries, audioEntry, readAssetCatalog, readCatalog, safePath, writeAssetCatalog } from "../openfilm/catalog.mjs";
import { fetchFiles } from "../openfilm/fetch.mjs";

const sound = {
  id: "audio/sfx/clean-whoosh-123abc.mp3",
  cat: "sound",
  group: "transition",
  kind: "sound",
  name: { en: "Clean whoosh" },
  tags: ["airy", "camera"],
  durationMs: 700,
};

test("openfilm catalog maps audio provenance/categories, rejects traversal, and catches duplicate IDs", (t) => {
  const entry = audioEntry(sound);
  assert.equal([entry.name, entry.category, entry.kind, entry.origin].join(","), "of-sfx-clean-whoosh-123abc,transitions,sfx,unknown");
  assert.equal(audioEntry({ ...sound, id: "sounds/whoosh.m4a" }).origin, "synth");
  assert.throws(() => audioEntry({ ...sound, group: "new-upstream-group" }), /category/);

  for (const bad of ["../outside", "a/../../outside", "C:/outside", "a\\outside", "/outside", "a//b"]) {
    assert.throws(() => safePath("C:/library", bad), /path/i, bad);
  }
  assert.match(safePath("C:/library", "audio/sfx/click.mp3"), /audio.*sfx.*click\.mp3$/);

  const root = mkdtempSync(join(tmpdir(), "openfilm-index-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "catalogs"));
  const save = (file, items) => writeFileSync(join(root, file), JSON.stringify({ items }));
  save("index.json", [sound]);
  save("catalogs/extra.json", [{ id: "effects/snow" }]);
  assert.equal(readCatalog(root).length, 2);
  save("catalogs/extra.json", [sound]);
  assert.throws(() => readCatalog(root), /duplicate/i);
  assert.equal(
    assetEntries([{ id: "transitions/page-turn", cat: "transition", group: "film", kind: "page", src: "page-turn.html", name: { en: "Page turn" } }], root)[0].data.format,
    "openfilm-page",
  );
});

test("fetchFiles resumes checkpoints and re-fetches damaged cached files", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "openfilm-resume-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.end("original asset");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const host = `http://127.0.0.1:${server.address().port}`;
  const checkpoint = join(root, "fetch.jsonl");
  const run = (paths) => fetchFiles({ root: join(root, "library"), paths, host, checkpoint, log: () => {} });
  await run(["audio/first.txt"]);
  appendFileSync(checkpoint, '{"interrupted":');
  await run(["audio/first.txt", "audio/second.txt"]);
  assert.equal(requests, 2);
  writeFileSync(join(root, "library/audio/first.txt"), "damaged");
  await run(["audio/first.txt", "audio/second.txt"]);
  assert.equal(requests, 3);
  assert.equal(readFileSync(join(root, "library/audio/first.txt"), "utf8"), "original asset");
});

test("buildAudio converts 48kHz PCM with -1 dBFS headroom, ignores .part files, and repairs over-level WAVs", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "openfilm-audio-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const library = join(root, "library"),
    vaultSound = join(root, "sound");
  mkdirSync(join(library, "audio/sfx"), { recursive: true });
  mkdirSync(vaultSound);
  const input = join(library, sound.id);
  const fixture = spawnSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "aevalsrc=sgn(sin(2*PI*1234*t)):s=22050:d=0.15", "-y", input],
    { timeout: 30000 },
  );
  assert.equal(fixture.status, 0, fixture.stderr?.toString());
  writeFileSync(join(vaultSound, "SOURCES.json"), JSON.stringify({ existing: { title: "Keep me" } }));
  const opts = { library, vaultSound, items: [sound], log: () => {} };
  assert.equal((await buildAudio(opts)).converted, 1);
  const file = join(vaultSound, "sfx/transitions/of-sfx-clean-whoosh-123abc.wav");
  const info = wavInfo(file);
  assert.equal([info.tag, info.bits, info.rate].join(","), "1,16,48000");
  copyFileSync(file, `${file}.4321.part.wav`);
  const lib = openSound(root, { soundTimeline: "audio.json", soundVault: "sound", sfx: "film-sfx" }).library();
  assert.ok(lib.every((x) => !x.name.includes(".part")));

  const hot = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-i", input, "-af", "volume=30dB", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", file],
    { timeout: 30000 },
  );
  assert.equal(hot.status, 0, hot.stderr?.toString());
  await buildAudio(opts);
  const repaired = JSON.parse(readFileSync(join(vaultSound, "PEAKS.json")));
  assert.ok(repaired["of-sfx-clean-whoosh-123abc"].peaks.every((x) => x <= 0.893));
});

test("writeAssetCatalog protects edited definitions and reflects edits via readAssetCatalog", (t) => {
  const root = mkdtempSync(join(tmpdir(), "openfilm-definitions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const item = { id: "motions/in-fade", cat: "effect", kind: "motion", group: "clip-in", name: { en: "Fade in" } };
  const library = join(root, "library");
  mkdirSync(library);
  const [entry] = writeAssetCatalog([item], library);
  writeFileSync(entry.data.file, JSON.stringify({ ...item, group: "custom", name: { en: "Soft entrance" } }));
  assert.throws(() => writeAssetCatalog([item], library), /changed|modified/i);
  assert.equal(readAssetCatalog(root)[0].title, "Soft entrance");
});
