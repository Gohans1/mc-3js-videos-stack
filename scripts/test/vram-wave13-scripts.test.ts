import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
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
import { join } from "node:path";

import { buildLoadEvalChromeArgs, sweepStaleLoadEvalProfiles } from "../evals/load/profile.ts";
import { CHROME_HYGIENE_ARGV, sweepStaleWebViewProfiles } from "../webview-profile.ts";
import { MC } from "./mc";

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

  test("mix leaves no mixed_* preview folder when the picture is damaged", () => {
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

    const failedMix = spawnSync(MC, ["mix", "renders/span_0-0.5.mp4"], {
      cwd: filmDir,
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(failedMix.status).not.toBe(0);
    expect(failedMix.stderr).toContain("Checking picture before replacing");
    expect(readdirSync(join(filmDir, "renders")).filter((name) => name.startsWith("mixed_"))).toEqual(
      [],
    );
  }, 20_000);
});
