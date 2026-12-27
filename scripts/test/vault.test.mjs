import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parseDotEnv } from "../vault.mjs";
import { openSound } from "../../packages/live-studio/src/sound.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

const mkTemp = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const fetchFixture = (t) => {
  const root = mkTemp(t, "vault-fetch-");
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "vault"), { recursive: true });
  writeFileSync(
    join(root, "vault.json"),
    JSON.stringify({ root: "vault", requiredDirectories: [], requiredFiles: [] }),
  );
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "root", private: true }));
  return { root };
};

test("fetch:sfx fails cleanly on 404 and overwrites invalid HTML responses with valid WAV", async (t) => {
  const f = fetchFixture(t);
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
  writeFileSync(join(f.root, "workspace.blood"), "");
  mkdirSync(join(f.root, "dist/bin"), { recursive: true });
  const program = join(f.root, "dist/bin/sound_vault.exe");
  copyFileSync(join(REPO_ROOT, "dist/bin/sound_vault.exe"), program);
  const runFetch = () =>
    new Promise((done, reject) => {
      const child = spawn(program, ["mixkit"], {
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
