import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { PIN, writeAssetCatalog } from "../openfilm/catalog.mjs";
import { verifyImport } from "../openfilm/verify.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("verifyImport rejects missing downloaded files and missing upstream catalogs", (t) => {
  const home = mkdtempSync(join(tmpdir(), "openfilm-verify-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "library"));
  const item = { id: "effects/missing", cat: "effect", kind: "page", src: "missing.html", name: { en: "Missing" } };
  writeFileSync(join(home, "library/index.json"), JSON.stringify({ items: [item] }));
  writeFileSync(
    join(home, "assets.json"),
    JSON.stringify([{ kind: "asset", id: "of-effects-missing", data: { upstreamId: item.id, file: "missing.html" } }]),
  );
  assert.throws(() => verifyImport({ home, vaultSound: join(home, "sound"), log: () => {} }), /missing.html/);

  writeFileSync(join(home, "missing.html"), "<html></html>");
  writeFileSync(
    join(home, "source.json"),
    JSON.stringify({ commit: PIN, sourceHashes: { "audio.json": "expected-hash" } }),
  );
  assert.throws(() => verifyImport({ home, vaultSound: join(home, "sound"), log: () => {} }), /audio.json/);
});

test("verifyImport enforces complete per-file checksum coverage across checkpoint tampering", (t) => {
  const home = mkdtempSync(join(tmpdir(), "openfilm-checksums-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const library = join(home, "library"),
    id = "stickers/emoji/alien";
  const put = (path, bytes) => {
    const file = join(library, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  const item = { id, kind: "page", cat: "sticker", group: "faces", name: { en: "Alien" }, src: "emoji.html" };
  put("index.json", JSON.stringify({ items: [item] }));
  put(`${id}/files.json`, JSON.stringify(["files/emoji.html", "saved.json"]));
  put(`${id}/files/emoji.html`, "<html>ok</html>");
  put(`${id}/saved.json`, "{}");
  writeAssetCatalog([item], library);
  const paths = [`${id}/files.json`, `${id}/files/emoji.html`, `${id}/saved.json`];
  const records = paths.map((path) => {
    const bytes = readFileSync(join(library, path));
    return { path, bytes: bytes.length, sha256: sha(bytes) };
  });
  const checkpoint = join(home, "fetch.jsonl");
  const saveLog = (rows) => writeFileSync(checkpoint, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  writeFileSync(
    join(home, "source.json"),
    JSON.stringify({
      commit: PIN,
      sourceHashes: { "index.json": sha(readFileSync(join(library, "index.json"))) },
      downloadedFiles: paths.length,
    }),
  );
  const check = () => verifyImport({ home, vaultSound: join(home, "sound"), log: () => {} });
  saveLog(records);
  assert.equal(check().downloadedFiles, 3);
  put(`${id}/files/emoji.html`, "CORRUPT");
  for (const rows of [null, records.slice(0, 1), Array(3).fill(records[0])]) {
    if (rows) saveLog(rows);
    else rmSync(checkpoint);
    assert.throws(check, /checksum|checkpoint/i);
  }
  put(`${id}/files/emoji.html`, "<html>ok</html>");
  saveLog(records);
  assert.equal(check().downloadedFiles, 3);
});
