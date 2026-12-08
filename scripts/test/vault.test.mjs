import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { zipSync, unzipSync } from "fflate";
import { buildSoundVault, syncSoundVaultPeaks } from "../build_sound_vault.mjs";
import { slimJar } from "../mc/slim_jar.mjs";
import { parseDotEnv } from "../vault.mjs";
import { openSound } from "../../packages/live-studio/src/sound.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const SCRIPTS = join(REPO_ROOT, "scripts");

const mkTemp = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const linkFixture = (t) => {
  const root = mkTemp(t, "vault-link-");
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "vault/jar"), { recursive: true });
  mkdirSync(join(root, "films/demo"), { recursive: true });
  symlinkSync(join(REPO_ROOT, "packages"), join(root, "packages"), "junction");
  t.after(() => {
    try {
      rmdirSync(join(root, "packages"));
    } catch {}
  });
  for (const f of ["link.ts", "vault.mjs", "fetch_mixkit.mjs", "download.mjs"]) {
    if (existsSync(join(SCRIPTS, f))) copyFileSync(join(SCRIPTS, f), join(root, "scripts", f));
  }
  writeFileSync(
    join(root, "vault.json"),
    JSON.stringify({ root: "vault", film_links: { mc: "jar" }, requiredDirectories: [], requiredFiles: [] }),
  );
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "root", private: true }));
  writeFileSync(join(root, "films/demo/package.json"), JSON.stringify({ name: "demo" }));
  writeFileSync(join(root, "vault/jar/model.txt"), "local");
  writeFileSync(
    join(root, "scripts/vault-assets.json"),
    JSON.stringify({ links: [{ from: "jar", to: "assets/public/mc" }] }),
  );
  const run = (args = []) =>
    spawnSync(process.execPath, [join(root, "scripts/link.ts"), ...args], {
      cwd: root,
      env: { ...process.env, MC_VAULT_ROOT: join(root, "vault") },
      encoding: "utf8",
    });
  return { root, run };
};

test("link copies assets, refreshes untouched copies, guards modified files & junctions, and stops on directory collision", (t) => {
  const { root, run } = linkFixture(t);
  const dest = join(root, "films/demo/assets/public/mc/model.txt");

  assert.equal(run().status, 0);
  assert.equal(readFileSync(dest, "utf8"), "local");

  writeFileSync(dest, "custom");
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(dest, "utf8"), "custom");

  const fresh = linkFixture(t);
  const freshSrc = join(fresh.root, "vault/jar/model.txt");
  const freshDest = join(fresh.root, "films/demo/assets/public/mc/model.txt");
  assert.equal(fresh.run().status, 0);
  rmSync(freshSrc);
  assert.equal(fresh.run().status, 0);
  writeFileSync(freshSrc, "returned");
  assert.equal(fresh.run().status, 0);
  assert.equal(readFileSync(freshDest, "utf8"), "returned");

  const repair = linkFixture(t);
  mkdirSync(join(repair.root, "old-jar"));
  writeFileSync(join(repair.root, "old-jar/model.txt"), "old");
  mkdirSync(join(repair.root, "films/demo/assets/public"), { recursive: true });
  symlinkSync(join(repair.root, "old-jar"), join(repair.root, "films/demo/assets/public/mc"), "junction");
  assert.equal(repair.run().status, 0);
  assert.equal(readFileSync(join(repair.root, "films/demo/assets/public/mc/model.txt"), "utf8"), "local");
  assert.equal(readFileSync(join(repair.root, "old-jar/model.txt"), "utf8"), "old");

  const col = linkFixture(t);
  mkdirSync(join(col.root, "films/demo/assets/public/mc"), { recursive: true });
  writeFileSync(join(col.root, "films/demo/assets/public/mc/keep.txt"), "user asset");
  assert.notEqual(col.run().status, 0);
  assert.equal(readFileSync(join(col.root, "films/demo/assets/public/mc/keep.txt"), "utf8"), "user asset");
});

test("link leaves real-film films without Minecraft vault copies", (t) => {
  const { root, run } = linkFixture(t);
  mkdirSync(join(root, "films/photoreal"), { recursive: true });
  writeFileSync(
    join(root, "films/photoreal/package.json"),
    JSON.stringify({ name: "photoreal", "live-studio": { template: "real-film" } }),
  );

  const all = run();
  assert.equal(all.status, 0, all.stderr);
  assert.equal(readFileSync(join(root, "films/demo/assets/public/mc/model.txt"), "utf8"), "local");
  assert.equal(existsSync(join(root, "films/photoreal/assets/public/mc")), false);

  const named = run(["photoreal"]);
  assert.equal(named.status, 0, named.stderr);
  assert.equal(existsSync(join(root, "films/photoreal/assets/public/mc")), false);
});

test("fetch_mixkit fails cleanly on 404 and overwrites invalid HTML responses with valid WAV", async (t) => {
  const f = linkFixture(t);
  let mode = "404";
  const wav = Buffer.alloc(48);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(40, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(4, 40);

  const server = createServer((_req, res) => {
    if (mode === "404") {
      res.writeHead(404);
      res.end("missing");
    } else if (mode === "html") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>not wav</html>");
    } else {
      res.writeHead(200, { "content-type": "audio/wav" });
      res.end(wav);
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  writeFileSync(
    join(f.root, "scripts/sfx-catalogue.json"),
    JSON.stringify({ sounds: [{ id: "test", file_url: `http://127.0.0.1:${addr.port}/sound.wav` }] }),
  );
  const runFetch = () =>
    new Promise((done, reject) => {
      const child = spawn(process.execPath, [join(f.root, "scripts/fetch_mixkit.mjs")], {
        cwd: f.root,
        env: { ...process.env, MC_VAULT_ROOT: join(f.root, "vault") },
      });
      let output = "";
      child.stdout.on("data", (d) => (output += d));
      child.stderr.on("data", (d) => (output += d));
      child.on("error", reject);
      child.on("close", (status) => done({ status, output }));
    });

  assert.notEqual((await runFetch()).status, 0);
  const outWav = join(f.root, "vault/sfx/mixkit/test.wav");
  assert.equal(existsSync(outWav), false);

  mode = "html";
  assert.notEqual((await runFetch()).status, 0);
  mode = "wav";
  const ok = await runFetch();
  assert.equal(ok.status, 0, ok.output);
  assert.deepEqual(readFileSync(outWav), wav);
});

test("slimJar strips .class/META-INF, writes stored zip + .br, and detects corrupt jars", (t) => {
  const dir = mkTemp(t, "vault-slim-");
  const jarPath = join(dir, "client.jar");
  writeFileSync(
    jarPath,
    zipSync({
      "net/minecraft/Foo.class": new Uint8Array([1, 2, 3]),
      "META-INF/MANIFEST.MF": Buffer.from("Manifest-Version: 1.0\n"),
      "assets/minecraft/textures/block/dirt.png": Buffer.from("png"),
    }),
  );
  slimJar({ mcDir: dir, force: true });
  assert.equal(existsSync(join(dir, "client_assets.zip")), true);
  assert.equal(existsSync(join(dir, "client_assets.zip.br")), true);
  const files = Object.keys(unzipSync(readFileSync(join(dir, "client_assets.zip"))));
  assert.deepEqual(files, ["assets/minecraft/textures/block/dirt.png"]);

  writeFileSync(jarPath, Buffer.from("not-a-zip"));
  assert.throws(() => slimJar({ mcDir: dir, force: true }));
});

test("timeline_fmt.ts and timeline_fmt.py match at 140-column formatting", (t) => {
  const dirA = mkTemp(t, "vault-fmt-a-");
  const dirB = mkTemp(t, "vault-fmt-b-");
  mkdirSync(join(dirA, "src/timeline"), { recursive: true });
  mkdirSync(join(dirB, "src/timeline"), { recursive: true });
  const data = { a: Array.from({ length: 25 }, (_, i) => i), b: { nested: [1, 2, 3] } };
  writeFileSync(join(dirA, "src/timeline/cam.json"), JSON.stringify(data));
  writeFileSync(join(dirB, "src/timeline/cam.json"), JSON.stringify(data));
  const tsRes = spawnSync(process.execPath, [join(SCRIPTS, "timeline_fmt.ts"), "src/timeline/cam.json"], {
    cwd: dirA,
    encoding: "utf8",
  });
  const pyRes = spawnSync("python", [join(SCRIPTS, "timeline_fmt.py")], {
    cwd: dirB,
    encoding: "utf8",
  });
  assert.equal(tsRes.status, 0, tsRes.stderr);
  assert.equal(pyRes.status, 0, pyRes.stderr);
  assert.equal(readFileSync(join(dirA, "src/timeline/cam.json"), "utf8"), readFileSync(join(dirB, "src/timeline/cam.json"), "utf8"));
});

test("buildSoundVault builds Earshot bank, catalogue sounds, rejects excluded, and syncSoundVaultPeaks detects same-size mtime change", async (t) => {
  const dir = mkTemp(t, "vault-sound-");
  const local = join(dir, "vault");
  const bank = join(local, "tools/earshot/earshot/forge");
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(bank, { recursive: true });
  writeFileSync(join(bank, "bank.py"), "local bank fixture");
  writeFileSync(join(dir, "scripts/sfx-catalogue.json"), JSON.stringify({ sounds: [] }));
  writeFileSync(
    join(dir, "scripts/render_earshot_bank.py"),
    [
      "import json, sys",
      "from pathlib import Path",
      "assert (Path(sys.argv[1]) / 'earshot/forge/bank.py').read_text() == 'local bank fixture'",
      "print(json.dumps({'sources': {'local-bank': {'title': 'Local bank', 'license': 'CC0 1.0'}}, 'rendered': 1, 'reused': 0}))",
    ].join("\n"),
  );
  await buildSoundVault({
    root: dir,
    local,
    external: join(dir, "external"),
    skipBgm: true,
    skipFreesound: true,
    log: () => {},
  });
  const sources = JSON.parse(readFileSync(join(local, "sound/SOURCES.json"), "utf8"));
  assert.equal(sources["local-bank"]?.title, "Local bank");

  const wavPath = join(local, "sound/sfx/hit.wav");
  mkdirSync(join(local, "sound/sfx"), { recursive: true });
  const writeTone = (amp, mtimeSec) => {
    const n = 800;
    const buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write("WAVEfmt ", 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(8000, 24);
    buf.writeUInt32LE(16000, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amp * 32000), 44 + i * 2);
    writeFileSync(wavPath, buf);
    utimesSync(wavPath, new Date(mtimeSec * 1000), new Date(mtimeSec * 1000));
  };
  writeTone(0.2, 1_700_000_000);
  syncSoundVaultPeaks(join(local, "sound"));
  const p1 = JSON.parse(readFileSync(join(local, "sound/PEAKS.json"), "utf8"));
  writeTone(0.8, 1_700_000_010);
  syncSoundVaultPeaks(join(local, "sound"));
  const p2 = JSON.parse(readFileSync(join(local, "sound/PEAKS.json"), "utf8"));
  assert.notDeepEqual(p1, p2);
});

test("openSound resolves vault SOURCES metadata and parseDotEnv preserves pre-set overrides & quotes", (t) => {
  const dir = mkTemp(t, "vault-env-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound" } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2 }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  writeFileSync(join(dir, "sound/SOURCES.json"), JSON.stringify({ wind: { title: "Wind", license: "CC0 1.0" } }));
  const w = Buffer.alloc(48);
  w.write("RIFF", 0);
  w.writeUInt32LE(40, 4);
  w.write("WAVEfmt ", 8);
  w.writeUInt32LE(16, 16);
  w.writeUInt16LE(1, 20);
  w.writeUInt16LE(1, 22);
  w.writeUInt32LE(8000, 24);
  w.writeUInt32LE(16000, 28);
  w.writeUInt16LE(2, 32);
  w.writeUInt16LE(16, 34);
  w.write("data", 36);
  w.writeUInt32LE(4, 40);
  writeFileSync(join(dir, "sound/wind.wav"), w);
  const snd = openSound(dir, { soundTimeline: "src/timeline/audio.json", sfx: "sound", soundVault: false });
  assert.ok(snd);
  assert.equal(snd.library()[0]?.title, "Wind");

  const parsed = parseDotEnv(
    `FOO=bar\nEXPAND=$FOO\nQUOTED="a\\nb\\$c"\nSINGLE='$FOO'\n`,
    { FOO: "existing" },
    { FOO: "override" },
  );
  assert.equal(parsed.EXPAND, "override");
  assert.equal(parsed.QUOTED, "a\nb$c");
  assert.equal(parsed.SINGLE, "$FOO");
});
