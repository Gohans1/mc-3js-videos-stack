import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { assetEntries, audioEntry, readAssetCatalog, readCatalog, safePath, writeAssetCatalog } from "../openfilm/catalog.mjs";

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
