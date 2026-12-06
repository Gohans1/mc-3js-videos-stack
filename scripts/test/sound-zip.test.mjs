import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { strToU8, zipSync } from "fflate";

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

test("packSound and restoreSound roundtrip vault + rebased OpenFilm paths, catch corruption, and handle Drive links", async (t) => {
  const { packSound, restoreSound, fetchSoundZip, driveDownloadUrl } = await import("../sound_zip.mjs");
  const { readAssetCatalog, writeAssetCatalog } = await import("../openfilm/catalog.mjs");
  const root = mkdtempSync(join(tmpdir(), "mc-sound-zip-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const old = { local: join(root, "old/vault"), external: join(root, "old/ext") };
  const fresh = { local: join(root, "new/vault"), external: join(root, "new/ext") };
  put(join(old.local, "openfilm/library/transitions/wipe/files/wipe.html"), "<html>wipe</html>");
  put(join(old.local, "openfilm/library/LICENSE.md"), "Microsoft MIT");
  put(join(old.local, "sound/sfx/comedy/mixkit-472.wav"), "trombone");
  put(join(old.local, "sound/SOURCES.json"), "{}");
  put(join(old.local, "sfx/mixkit/.sort-cache.json"), "{}");
  put(join(old.local, "sound/sfx/comedy/mixkit-9.wav.123.part.wav"), "half");
  writeAssetCatalog([{ id: "transitions/wipe", kind: "page", cat: "transition", group: "wipe", src: "wipe.html", name: { en: "Wipe" } }], join(old.local, "openfilm/library"));

  const zip = join(root, "sound.zip");
  assert.equal((await packSound({ ...old, out: zip, log: () => {} })).files, 5);
  await restoreSound({ zip, ...fresh, log: () => {} });
  const [entry] = readAssetCatalog(join(fresh.local, "openfilm"));
  assert.equal(entry.data.file, join(fresh.local, "openfilm/library/transitions/wipe/files/wipe.html"));
  assert.equal(existsSync(join(fresh.local, "sfx/mixkit/.sort-cache.json")), false);
  assert.deepEqual(await restoreSound({ zip, ...fresh, log: () => {} }), { written: 0, kept: 5 });

  const bytes = readFileSync(zip);
  bytes[bytes.indexOf("trombone")] = "T".charCodeAt(0);
  const badZip = join(root, "bad-crc.zip");
  writeFileSync(badZip, bytes);
  await assert.rejects(restoreSound({ zip: badZip, local: join(root, "v2"), external: join(root, "e2"), log: () => {} }), /damaged/);

  assert.equal(
    driveDownloadUrl("https://drive.google.com/file/d/1AbC-d_9/view?usp=sharing"),
    "https://drive.usercontent.google.com/download?id=1AbC-d_9&export=download&confirm=t",
  );
  let body = "<!DOCTYPE html><title>Google Drive - Sign in</title>";
  const srv = createServer((_req, res) => res.end(body));
  await new Promise((done) => srv.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => srv.close(done)));
  const link = `http://127.0.0.1:${srv.address().port}/sound.zip`;
  const dlDir = join(root, "dl");
  mkdirSync(dlDir);
  await assert.rejects(fetchSoundZip(link, dlDir), /download it in a browser/);
  assert.deepEqual(readdirSync(dlDir), []);
  body = Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(16)]);
  assert.deepEqual(readFileSync(await fetchSoundZip(link, dlDir)), body);
});

test("packVault splits core/heavy preserving jar/client.jar order and restoreVault enforces archive and symlink confinement", async (t) => {
  const { packVault, restoreVault } = await import("../sound_zip.mjs");
  const yauzl = (await import("yauzl")).default;
  const { promisify } = await import("node:util");
  const root = mkdtempSync(join(tmpdir(), "mc-vault-safety-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const oldVault = join(root, "old/vault");
  const outside = join(root, "outside");
  put(join(outside, "leak.txt"), "secret");
  put(join(oldVault, "jar/client.jar"), "jar");
  put(join(oldVault, "jar/client_assets.zip"), "zip");
  put(join(oldVault, "jar/client_assets.zip.br"), "br");
  put(join(oldVault, "packs/mod.jar"), "mod");
  put(join(oldVault, "sound/sfx/hit.wav"), "wav");
  put(join(oldVault, "tools/media/venv/python.exe"), "skip");
  put(join(oldVault, "cache/mc-catalog.v1.json"), "skip");
  symlinkSync(outside, join(oldVault, "packs/sublink"), process.platform === "win32" ? "junction" : "dir");

  const coreZip = join(root, "core.zip");
  const heavyZip = join(root, "heavy.zip");
  assert.equal((await packVault({ local: oldVault, out: coreZip, part: "core", log: () => {} })).files, 4);
  assert.equal((await packVault({ local: oldVault, out: heavyZip, part: "heavy", log: () => {} })).files, 1);

  const order = [];
  const zf = await promisify(yauzl.open)(coreZip, { lazyEntries: true });
  await new Promise((done, fail) => {
    zf.on("error", fail);
    zf.on("end", done);
    zf.on("entry", (e) => (order.push(e.fileName), zf.readEntry()));
    zf.readEntry();
  });
  assert.deepEqual(
    order.filter((name) => name.startsWith("jar/")),
    ["jar/client.jar", "jar/client_assets.zip", "jar/client_assets.zip.br"],
  );
  assert.ok(order.includes("packs/mod.jar"));

  for (const { label, entries } of [
    { label: "tools", entries: { "tools/media/python.exe": strToU8("x") } },
    { label: "traversal", entries: { "packs/../../escape.txt": strToU8("x") } },
    { label: "nul", entries: { "packs/a\0b.jar": strToU8("x") } },
    { label: "foreign", entries: { "notes/todo.txt": strToU8("x") } },
  ]) {
    const zpath = join(root, `${label}.zip`);
    writeFileSync(zpath, zipSync(entries, { level: 0 }));
    const dest = join(root, `vault-${label}`);
    await assert.rejects(restoreVault({ zip: zpath, local: dest, log: () => {} }), /not a vault archive|outside|invalid/i);
    assert.equal(existsSync(dest), false);
  }

  const victim = join(root, "victim/vault");
  const esc = join(root, "esc");
  mkdirSync(victim, { recursive: true });
  mkdirSync(esc, { recursive: true });
  symlinkSync(esc, join(victim, "packs"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(restoreVault({ zip: coreZip, local: victim, log: () => {} }), /symlink|junction|real directory/i);
  assert.equal(existsSync(join(esc, "mod.jar")), false);

  const collideVault = join(root, "collide/vault");
  mkdirSync(join(collideVault, "packs/collide.jar"), { recursive: true });
  const emptyZip = join(root, "collide.zip");
  writeFileSync(emptyZip, zipSync({ "packs/collide.jar": new Uint8Array(0) }, { level: 0 }));
  await assert.rejects(restoreVault({ zip: emptyZip, local: collideVault, log: () => {} }), /directory|refus/i);
});

test("pack_vault CLI and setupVault handle split/single-part flags, Drive hash stability, and temp cleanup on failure", async (t) => {
  const { packVault } = await import("../sound_zip.mjs");
  const { setupVault } = await import("../setup_vault.mjs");
  const root = mkdtempSync(join(tmpdir(), "mc-setup-vault-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const srcVault = join(root, "src/vault");
  put(join(srcVault, "packs/mod.jar"), "jar");
  put(join(srcVault, "sound/sfx/a.wav"), "wav");
  put(join(srcVault, "sound/SOURCES.json"), "{}");
  put(join(srcVault, "sound/PEAKS.json"), "{}");

  const packScript = fileURLToPath(new URL("../pack_vault.mjs", import.meta.url));
  const outDir = join(root, "out");
  const split = spawnSync(process.execPath, [packScript, outDir, "--json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, MC_VAULT_ROOT: srcVault, MC_VAULT_EXTERNAL: join(root, "ext") },
  });
  assert.equal(split.status, 0, split.stderr);
  const archives = JSON.parse(split.stdout).archives;
  assert.deepEqual(archives.map((a) => a.part), ["core", "heavy"]);
  assert.equal(spawnSync(process.execPath, [packScript, "--part", "bogus"], { encoding: "utf8" }).status, 2);

  const coreZip = join(root, "core.zip");
  const heavyZip = join(root, "heavy.zip");
  await packVault({ local: srcVault, out: coreZip, part: "core", log: () => {} });
  await packVault({ local: srcVault, out: heavyZip, part: "heavy", log: () => {} });

  const calls = [];
  const baseOpts = (local) => ({
    local,
    external: join(root, "no-ext"),
    toolsCheck: () => ({ stop: [], later: [] }),
    prepareBase: async () => calls.push("base"),
    runScript: (n) => calls.push(n),
    runFetchSoundRaw: async () => (calls.push("fetchSoundRaw"), { failed: [], waiting: [] }),
    log: () => {},
  });

  const names = [];
  const temps = [];
  await setupVault({
    argv: ["--vault-zip", "https://drive.google.com/file/d/AbCdEf123/view", "--vault-zip", "https://example.com/h.zip"],
    ...baseOpts(join(root, "restored/vault")),
    fetchZip: async (_link, _dir, { name }) => {
      const i = names.length;
      names.push(name);
      const copy = join(root, `tmp-${i}-${name}`);
      writeFileSync(copy, readFileSync([coreZip, heavyZip][i]));
      temps.push(copy);
      return copy;
    },
  });
  for (const f of temps) assert.equal(existsSync(f), false);
  assert.equal(calls.includes("build_sound_vault.mjs"), false);

  let orphan = "";
  await assert.rejects(
    setupVault({
      argv: ["--sound-zip", "https://example.com/not-sound.zip"],
      ...baseOpts(join(root, "bad-sound/vault")),
      fetchZip: async (_link, _dir, { name }) => {
        orphan = join(root, `orphan-${name}`);
        writeFileSync(orphan, readFileSync(coreZip));
        return orphan;
      },
    }),
    /not a sound zip/i,
  );
  assert.equal(existsSync(orphan), false);
});
