import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";

import { validAudio, validWav } from "../download.mjs";
import { buildLoadEvalChromeArgs, sweepStaleLoadEvalProfiles } from "../evals/load/profile.ts";
import { extractChromeHeadlessZip } from "../setup_chrome.ts";
import { restoreSound } from "../sound_zip.mjs";
import { CHROME_HYGIENE_ARGV, sweepStaleWebViewProfiles } from "../webview-profile.ts";
import { awaitZipClose, trackZipClose, type CloseableZipFile } from "../zip-close.mjs";

const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const MIX_PY = resolve(SCRIPTS_DIR, "sound", "mix.py");
const MATCH_REF_PY = resolve(SCRIPTS_DIR, "sound", "match_ref.py");
const SOUND_DIR = resolve(SCRIPTS_DIR, "sound");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const writeValidWav = (filePath: string, durSec = 0.25, rate = 48_000) => {
  mkdirSync(dirname(filePath), { recursive: true });
  const frames = Math.max(1, Math.floor(rate * durSec));
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.25 * 32767);
    buf.writeInt16LE(sample, 44 + i * 4);
    buf.writeInt16LE(sample, 46 + i * 4);
  }
  writeFileSync(filePath, buf);
};

describe("wave13 scripts fixes", () => {
  test("sweepStaleWebViewProfiles & sweepStaleLoadEvalProfiles sweep aged alive-PID dirs while keeping fresh and self-PID dirs, and hygiene argv limits caches", () => {
    expect(CHROME_HYGIENE_ARGV).toContain("--disk-cache-size=1");
    expect(CHROME_HYGIENE_ARGV).toContain("--media-cache-size=1");

    const root = makeTemp("w13-prof-");
    const nowMs = 10_000_000_000;
    const pidMaxAgeMs = 60_000;
    const otherAlivePid = process.pid + 10_000;

    const agedOtherWebView = join(root, `w13-wv-${otherAlivePid}-aged`);
    const freshOtherWebView = join(root, `w13-wv-${otherAlivePid}-fresh`);
    const agedSelfWebView = join(root, `w13-wv-${process.pid}-self`);

    const agedOtherLoad = join(root, `load_eval_${otherAlivePid}_aged`);
    const freshOtherLoad = join(root, `load_eval_${otherAlivePid}_fresh`);
    const agedSelfLoad = join(root, `load_eval_${process.pid}_self`);

    for (const d of [
      agedOtherWebView,
      freshOtherWebView,
      agedSelfWebView,
      agedOtherLoad,
      freshOtherLoad,
      agedSelfLoad,
    ]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "marker"), "1");
    }

    const agedDate = new Date(nowMs - pidMaxAgeMs - 5_000);
    const freshDate = new Date(nowMs - 5_000);
    for (const d of [agedOtherWebView, agedSelfWebView, agedOtherLoad, agedSelfLoad]) {
      utimesSync(d, agedDate, agedDate);
    }
    for (const d of [freshOtherWebView, freshOtherLoad]) {
      utimesSync(d, freshDate, freshDate);
    }

    const isAlive = (pid: number) => pid === process.pid || pid === otherAlivePid;

    const wvRemoved = sweepStaleWebViewProfiles("w13-wv", {
      tempDir: root,
      isAlive,
      pidMaxAgeMs,
      now: () => nowMs,
    });
    expect(wvRemoved).toBe(1);
    expect(existsSync(agedOtherWebView)).toBe(false);
    expect(existsSync(freshOtherWebView)).toBe(true);
    expect(existsSync(agedSelfWebView)).toBe(true);

    const loadRemoved = sweepStaleLoadEvalProfiles({
      tempDir: root,
      isAlive,
      pidMaxAgeMs,
      now: () => nowMs,
    });
    expect(loadRemoved).toBe(1);
    expect(existsSync(agedOtherLoad)).toBe(false);
    expect(existsSync(freshOtherLoad)).toBe(true);
    expect(existsSync(agedSelfLoad)).toBe(true);

    const loadArgv = buildLoadEvalChromeArgs(agedSelfLoad);
    expect(loadArgv).toContain("--disk-cache-size=1");
    expect(loadArgv).toContain("--media-cache-size=1");
  });

  test("validWav and validAudio validate header and byte size without failing on missing files", async () => {
    const root = makeTemp("w13-wav-");
    const validPath = join(root, "valid.wav");
    const shortPath = join(root, "short.wav");
    const badHeaderPath = join(root, "bad-header.wav");
    const missingPath = join(root, "missing.wav");

    writeValidWav(validPath);
    writeFileSync(shortPath, "RIFF1234WAVE");
    writeFileSync(badHeaderPath, Buffer.alloc(128, 0x41));

    expect(await validWav(validPath)).toBe(true);
    expect(await validAudio(validPath)).toBe(true);
    expect(await validWav(shortPath)).toBe(false);
    expect(await validAudio(shortPath)).toBe(false);
    expect(await validWav(badHeaderPath)).toBe(false);
    expect(await validWav(missingPath)).toBe(false);
    expect(await validAudio(missingPath)).toBe(false);
  }, 20_000);

  test("sound_zip restoreSound and setup_chrome extractChromeHeadlessZip await zip close before settling so immediate rmSync succeeds", async () => {
    const root = makeTemp("w13-zip-");

    const okSoundZip = join(root, "sound-ok.zip");
    writeFileSync(
      okSoundZip,
      zipSync({
        "sound/sfx/hit.wav": strToU8("wave-bytes"),
      }),
    );
    const restoredOk = await restoreSound({
      zip: okSoundZip,
      local: join(root, "vault-ok"),
      log: () => {},
    });
    expect(restoredOk).toEqual({ written: 1, kept: 0 });
    rmSync(okSoundZip, { force: true });
    expect(existsSync(okSoundZip)).toBe(false);

    const badSoundZip = join(root, "sound-bad.zip");
    writeFileSync(
      badSoundZip,
      zipSync({
        "notes/escape.txt": strToU8("nope"),
      }),
    );
    await expect(
      restoreSound({
        zip: badSoundZip,
        local: join(root, "vault-bad"),
        log: () => {},
      }),
    ).rejects.toThrow(/not a sound zip/i);
    rmSync(badSoundZip, { force: true });
    expect(existsSync(badSoundZip)).toBe(false);

    const badCrcBytes = Buffer.from(
      zipSync({ "sound/sfx/hit.wav": [strToU8("good-data"), { level: 0 }] }),
    );
    const badOffset = badCrcBytes.indexOf("good-data");
    expect(badOffset).toBeGreaterThan(-1);
    badCrcBytes[badOffset] = "X".charCodeAt(0);
    const badCrcZip = join(root, "sound-crc.zip");
    writeFileSync(badCrcZip, badCrcBytes);
    await expect(
      restoreSound({
        zip: badCrcZip,
        local: join(root, "vault-crc"),
        log: () => {},
      }),
    ).rejects.toThrow(/damaged/);
    rmSync(badCrcZip, { force: true });
    expect(existsSync(badCrcZip)).toBe(false);

    const chromeOkZip = join(root, "chrome-ok.zip");
    writeFileSync(
      chromeOkZip,
      zipSync({
        "chrome-headless-shell-win64/chrome-headless-shell.exe": strToU8("MZ"),
      }),
    );
    const extracted = await extractChromeHeadlessZip(chromeOkZip, join(root, "chrome-out"), {
      platformTag: "win64",
      platform: "win32",
    });
    expect(extracted.files).toBe(1);
    rmSync(chromeOkZip, { force: true });
    expect(existsSync(chromeOkZip)).toBe(false);

    const chromeFailZip = join(root, "chrome-fail.zip");
    writeFileSync(
      chromeFailZip,
      zipSync({
        "chrome-headless-shell-win64/blocked/file.txt": strToU8("data"),
      }),
    );
    const blockedDest = join(root, "chrome-blocked");
    mkdirSync(blockedDest, { recursive: true });
    writeFileSync(join(blockedDest, "blocked"), "not-a-directory");
    await expect(
      extractChromeHeadlessZip(chromeFailZip, blockedDest, {
        platformTag: "win64",
        platform: "win32",
      }),
    ).rejects.toThrow();
    rmSync(chromeFailZip, { force: true });
    expect(existsSync(chromeFailZip)).toBe(false);

    const silentZip = Object.assign(new EventEmitter(), {
      isOpen: true,
      close() {
        this.isOpen = false;
      },
    }) as unknown as CloseableZipFile;
    trackZipClose(silentZip);
    await awaitZipClose(silentZip, 25);
    expect(silentZip.isOpen).toBe(false);
  });

  test("mix.py and match_ref.py pass py_compile, mix.py cleans failed mixed_* preview dirs, and match_ref.py retries Windows PermissionError", () => {
    const pyCompile = spawnSync(PYTHON, ["-m", "py_compile", MIX_PY, MATCH_REF_PY], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(pyCompile.status, pyCompile.stderr).toBe(0);

    const filmDir = makeTemp("w13-mix-preview-");
    mkdirSync(join(filmDir, "src/timeline"), { recursive: true });
    mkdirSync(join(filmDir, "renders"), { recursive: true });
    writeFileSync(
      join(filmDir, "package.json"),
      JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }),
    );
    writeFileSync(
      join(filmDir, "src/edit.json"),
      JSON.stringify({ end: 2, voice: { lines: [], warp: [] } }),
    );
    writeFileSync(
      join(filmDir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, beds: [], sfx: [] }),
    );

    const previewMp4 = join(filmDir, "renders", "span_0-0.5.mp4");
    const makeVid = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=24:d=0.5",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        previewMp4,
      ],
      { encoding: "utf8", timeout: 15_000 },
    );
    expect(makeVid.status, makeVid.stderr).toBe(0);
    const mp4Bytes = readFileSync(previewMp4);
    truncateSync(previewMp4, Math.max(64, mp4Bytes.byteLength - 64));

    const failedMix = spawnSync(PYTHON, [MIX_PY, "renders/span_0-0.5.mp4"], {
      cwd: filmDir,
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(failedMix.status).not.toBe(0);
    expect(failedMix.stderr).toContain("Checking picture before replacing");
    expect(readdirSync(join(filmDir, "renders")).filter((name) => name.startsWith("mixed_"))).toEqual(
      [],
    );

    const matchDir = makeTemp("w13-match-ref-");
    const pyMatch = `
import json, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(SOUND_DIR)})
import match_ref

match_ref.time.sleep = lambda _s: None
root = Path(${JSON.stringify(matchDir)})
target = root / "matches.json"
orig_replace = Path.replace
state = {"attempts": 0}

def flaky_replace(self, dst):
    state["attempts"] += 1
    if state["attempts"] < 3:
        err = PermissionError(13, "Access denied")
        err.winerror = 5
        raise err
    return orig_replace(self, dst)

Path.replace = flaky_replace
try:
    match_ref.save_report(target, {"ok": True})
finally:
    Path.replace = orig_replace

assert state["attempts"] == 3, state
assert json.loads(target.read_text(encoding="utf-8")) == {"ok": True}
assert list(root.glob("*.tmp")) == []

def always_locked(self, dst):
    err = PermissionError(13, "Sharing violation")
    err.winerror = 32
    raise err

Path.replace = always_locked
raised = False
try:
    match_ref.save_report(target, {"ok": False})
except PermissionError:
    raised = True
finally:
    Path.replace = orig_replace

assert raised
assert json.loads(target.read_text(encoding="utf-8")) == {"ok": True}
assert list(root.glob("*.tmp")) == []
print("ok")
`;
    const matchRes = spawnSync(PYTHON, ["-B", "-c", pyMatch], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(matchRes.status, matchRes.stderr).toBe(0);
    expect(matchRes.stdout.trim()).toBe("ok");
  }, 20_000);
});
