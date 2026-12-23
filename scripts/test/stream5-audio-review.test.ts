import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { annotateLightingResult, collectIntentionalDeltaWindows } from "../review/qc.ts";

const NO_FFMPEG =
  spawnSync("ffmpeg", ["-version"]).status === 0
    ? false
    : "skipped: ffmpeg not found; install FFmpeg and put it on PATH";
if (NO_FFMPEG) console.warn(NO_FFMPEG);

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeMonoWav(filePath: string, sampleRate: number, durationSec: number, renderSample: (t: number) => number): void {
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.max(-1, Math.min(1, renderSample(i / sampleRate)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  writeFileSync(filePath, buf);
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Stream 5A sound & review upgrades", () => {
  test("listen.py flags sub-bass-heavy mix invisible on phone speakers and passes mid-band mix", () => {
    const dir = makeTempDir("s5-listen-");
    const subHeavyWav = join(dir, "sub-heavy.wav");
    const midCleanWav = join(dir, "mid-clean.wav");

    writeMonoWav(subHeavyWav, 44100, 1.0, (t) => 0.7 * Math.sin(2 * Math.PI * 75 * t) + 0.04 * Math.sin(2 * Math.PI * 1000 * t));
    writeMonoWav(midCleanWav, 44100, 1.0, (t) => 0.45 * Math.sin(2 * Math.PI * 1000 * t) + 0.05 * Math.sin(2 * Math.PI * 80 * t));

    const pyCode = [
      "import importlib.util, json, sys",
      "spec = importlib.util.spec_from_file_location('listen_mod', 'scripts/sound/listen.py')",
      "mod = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(mod)",
      "print(json.dumps({'sub': mod.phone_speaker_check(sys.argv[1]), 'mid': mod.phone_speaker_check(sys.argv[2])}))",
    ].join("; ");
    const pyRun = spawnSync("python", ["-c", pyCode, subHeavyWav, midCleanWav], { encoding: "utf8" });
    expect(pyRun.status).toBe(0);
    const parsed = JSON.parse(pyRun.stdout) as {
      sub: { subBassDb: number; phoneBandDb: number; marginDb: number; warn: boolean; message: string | null };
      mid: { subBassDb: number; phoneBandDb: number; marginDb: number; warn: boolean };
    };
    expect(parsed.sub.warn).toBe(true);
    expect(parsed.sub.marginDb).toBeLessThanOrEqual(-6);
    expect(parsed.sub.message).toContain("phone");
    expect(parsed.mid.warn).toBe(false);

    const helpRun = spawnSync("python", ["scripts/sound/listen.py", "--help"], { encoding: "utf8" });
    expect(helpRun.status).toBe(0);
  });

  test.skipIf(!!NO_FFMPEG)("sheet.py --exact-frames records exactFrame indices and extracts exact frames", () => {
    const dir = makeTempDir("s5-sheet-exact-");
    const videoPath = join(dir, "sample.mp4");
    const mkVid = spawnSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=160x90:rate=30:duration=0.4",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        videoPath,
      ],
      { encoding: "utf8" },
    );
    expect(mkVid.status).toBe(0);

    const sheetScript = join(process.cwd(), "scripts", "review", "sheet.py");
    const run = spawnSync(
      "python",
      [sheetScript, videoPath, "frames", "0.1,0.3", "--exact-frames"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(run.status).toBe(0);

    const indexLine = run.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith("index:"));
    expect(indexLine).toBeTruthy();
    const indexPath = indexLine!.slice("index:".length).trim();
    const indexJson = JSON.parse(readFileSync(indexPath, "utf8")) as {
      complete: boolean;
      exactFrames: boolean;
      entries: Array<{ exactFrame?: number; frame?: string }>;
    };
    expect(indexJson.complete).toBe(true);
    expect(indexJson.exactFrames).toBe(true);
    expect(indexJson.entries.map((e) => e.exactFrame)).toEqual([3, 9]);
    expect(existsSync(indexJson.entries[0]!.frame!)).toBe(true);
    expect(existsSync(indexJson.entries[1]!.frame!)).toBe(true);
  });

  test("qc.ts detects fast camera pans and flash windows and annotates lighting-jump findings", () => {
    const filmDir = makeTempDir("s5-qc-film-");
    const tlDir = join(filmDir, "src", "timeline");
    mkdirSync(tlDir, { recursive: true });

    writeFileSync(
      join(tlDir, "cam.json"),
      JSON.stringify([
        { t: 0, p: [0, 1.5, 5], l: [0, 1.5, 0], fov: 50 },
        { t: 2.0, p: [0, 1.5, 5], l: [0, 1.5, 0], fov: 50 },
        { t: 2.3, p: [3.2, 1.5, 4], l: [-8, 1.5, 0], fov: 50 },
        { t: 4.5, p: [3.2, 1.5, 4], l: [-8, 1.5, 0], fov: 50 },
      ]),
    );
    writeFileSync(
      join(tlDir, "fx.json"),
      JSON.stringify({
        flash: [{ t: 3.5, dur: 0.2 }],
      }),
    );

    const windows = collectIntentionalDeltaWindows({ filmDir, pkg: {} });
    expect(windows.some((w) => w.reason === "fast-pan" && w.fromSec <= 2.1 && w.toSec >= 2.25)).toBe(true);
    expect(windows.some((w) => w.reason === "flash" && w.fromSec <= 3.5 && w.toSec >= 3.6)).toBe(true);

    const fakeAudit = {
      cutsUsed: [],
      fadeWindows: [],
      result: {
        status: "fail" as const,
        summary: "lighting-jump at 2.20s",
        metrics: {
          frameCount: 120,
          fps: 30,
          glareRate: 0,
          washoutRate: 0,
          crushedRate: 0,
          flatRate: 0,
          jumpCount: 2,
          avgP99: 210,
          avgMean: 110,
          avgP05: 15,
        },
        findings: [
          {
            kind: "lighting-jump" as const,
            severity: "fail" as const,
            t: 2.2,
            message: "sudden luminance jump at 2.20s",
          },
          {
            kind: "lighting-jump" as const,
            severity: "fail" as const,
            t: 3.55,
            message: "flash jump at 3.55s",
          },
        ],
      },
    };

    const annotated = annotateLightingResult(fakeAudit, windows);
    expect(annotated.annotatedCount).toBe(2);
    expect(annotated.result.status).toBe("warn");
    expect(annotated.result.findings[0]!.message).toContain("intentional fast-pan");
    expect(annotated.result.findings[1]!.message).toContain("intentional flash");
    expect(annotated.result.summary).toContain("annotated 2 lighting-jump");
  });
});
