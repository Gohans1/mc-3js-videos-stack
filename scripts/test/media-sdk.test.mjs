import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mediaFixture } from "./media-fixture.mjs";

const adapter = fileURLToPath(new URL("../media/audio_sdk.py", import.meta.url));
const MEDIA = fileURLToPath(new URL("../../dist/bin/media.exe", import.meta.url));
const media = mediaFixture();

const effectsHome = process.env.MC_MEDIA_HOME;
const effectsPython = effectsHome && join(effectsHome, "effects", "env", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");

test("effects replay preserves quad channels and independent framing", { skip: !(effectsPython && existsSync(effectsPython)) }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "media-effects-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "gain.json");
  writeFileSync(config, '[{"name":"Gain","parameters":{"gain_db":0}}]');
  const src = join(dir, "quad.wav");
  media(src, ["-f", "lavfi", "-i", "aevalsrc=0.25*cos(2*PI*500*t)|0.25*cos(2*PI*1000*t)|0.25*cos(2*PI*1500*t)|0.25*cos(2*PI*2000*t):c=quad:s=48000:d=0.1", "-c:a", "pcm_s24le"]);
  const r = spawnSync(MEDIA, ["effects", src, "--to", String(4 / 48000), "--tail", "0", "--config", config, "--out", dir, "--minutes", "0.5"], { encoding: "utf8", timeout: 35000 });
  assert.equal(r.status, 0, r.stderr);
  const folder = JSON.parse(r.stdout).folder;
  const [exe, ...args] = JSON.parse(readFileSync(join(folder, "result.json"), "utf8")).decodeCommand;
  args[args.length - 1] = join(folder, "replay.wav");
  assert.equal(spawnSync(exe, args, { encoding: "utf8" }).status, 0);
});

test("SDK preflight blocks debug_file overwrite and output_format path escapes before running inference", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-security-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source.wav");
  const cfg = join(root, "config.json");
  const out = join(root, "jobs");
  writeFileSync(source, "source bytes");
  writeFileSync(cfg, JSON.stringify({ debug_file: source }));
  const mel = spawnSync(MEDIA, ["melody", source, "--config", cfg, "--out", out], { encoding: "utf8", env: { ...process.env, MC_MEDIA_HOME: join(root, "empty") } });
  assert.equal(mel.status, 2);
  assert.match(mel.stderr, /debug_file/);
  assert.equal(readFileSync(source, "utf8"), "source bytes");

  for (const fmt of ["wav/../../../source.wav", "C:source.wav"]) {
    writeFileSync(cfg, JSON.stringify({ output_format: fmt }));
    const sep = spawnSync(MEDIA, ["separate", source, "--config", cfg, "--out", out], { encoding: "utf8", env: { ...process.env, MC_MEDIA_HOME: join(root, "empty") } });
    assert.equal(sep.status, 2);
    assert.equal(existsSync(out), false);
  }
});

test("timeline schema rejects malformed shapes, non-boolean gap, non-string name, and negative duration", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-timeline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "edit.json");
  const out = join(root, "evidence");
  const bads = [
    { doc: { fps: 24, tracks: [null] }, re: /must be an object/ },
    { doc: { fps: 24, tracks: [{ clips: [{ url: "file:///a.mp4", duration: 24, gap: "false" }] }] }, re: /gap must be a boolean/ },
    { doc: { fps: 24, tracks: [{ name: null, clips: [] }] }, re: /name must be a string/ },
    { doc: { fps: 24, tracks: [{ clips: [{ url: "file:///a.mp4", start: 0, duration: -1 }] }] }, re: /duration/ },
  ];
  for (const { doc, re } of bads) {
    writeFileSync(source, JSON.stringify(doc));
    const r = spawnSync(MEDIA, ["timeline", source, "--out", out, "--dry-run"], { encoding: "utf8" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, re);
    assert.equal(existsSync(out), false);
  }
});

test("note_rows, BOM configs, and Unicode cp1252 preflight succeed without writing outputs", (t) => {
  const notes = spawnSync("python", ["-c", "import runpy,sys,json; from decimal import Decimal; m=runpy.run_path(sys.argv[1]); print(json.dumps(m['note_rows']([(0.1,0.5,60,0.7,[Decimal(0),Decimal(1)])],10)))", adapter], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(notes.stdout), [{ start: 10.1, end: 10.5, midiPitch: 60, amplitude: 0.7, pitchBends: [0, 1] }]);
  const root = mkdtempSync(join(tmpdir(), "media-sdk-utf8-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "dòng-nhạc.wav");
  const config = join(root, "cấu-hình.json");
  const output = join(root, "mục-xuất");
  writeFileSync(source, "dry-run");
  writeFileSync(config, "\uFEFF" + JSON.stringify([{ name: "Gain", parameters: { gain_db: 0 } }]));
  const res = spawnSync(MEDIA, ["effects", source, "--config", config, "--out", output, "--dry-run"], {
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "0", PYTHONIOENCODING: "cp1252" },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).source, source);
  assert.equal(existsSync(output), false);
});
