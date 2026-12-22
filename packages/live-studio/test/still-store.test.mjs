import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { renderAssetIdentity } from "../src/render-assets.mjs";
import { createStillStore } from "../src/still-store.mjs";

const film = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "still-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "assets/public"), { recursive: true });
  mkdirSync(join(dir, "renders"));
  writeFileSync(join(dir, "assets/public/sky.hdr"), "sky");
  writeFileSync(join(dir, "renders/still_3s.jpg"), "picture");
  const store = createStillStore(dir, join(dir, "renders"));
  store.record("still_3s.jpg", "key-a", { "/sky.hdr": renderAssetIdentity(join(dir, "assets/public/sky.hdr")) });
  return { dir, store };
};
const touch = (file) => utimesSync(file, new Date(), new Date(Date.now() + 5000));

test("a still is current only for the same key, the same picture file and the same served assets", (t) => {
  const { store } = film(t);
  assert.equal(store.isCurrent("still_3s.jpg", "key-a"), true);
  assert.equal(store.isCurrent("still_3s.jpg", "key-b"), false);
  assert.equal(store.isCurrent("still_9s.jpg", "key-a"), false);
});

test("a changed asset or a picture written over by something else is not current", (t) => {
  const changed = film(t);
  writeFileSync(join(changed.dir, "assets/public/sky.hdr"), "another sky");
  assert.equal(changed.store.isCurrent("still_3s.jpg", "key-a"), false);

  const over = film(t);
  touch(join(over.dir, "renders/still_3s.jpg"));
  assert.equal(over.store.isCurrent("still_3s.jpg", "key-a"), false);
});

test("a still written or kept after a moment counts as in use since then", (t) => {
  const { store } = film(t);
  const soon = Date.now() + 2000;
  assert.equal(store.usedSince("still_3s.jpg", soon), false);
  store.claim("still_3s.jpg", new Date(soon + 1000));
  assert.equal(store.usedSince("still_3s.jpg", soon), true);
  assert.equal(store.usedSince("still_9s.jpg", soon), false);
});
