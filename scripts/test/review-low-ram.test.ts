import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";

const REVIEW_DIR = resolve(import.meta.dir, "../review");
const temps: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("low-RAM review scripts", () => {
  test("frame_metrics.py uses float32 precision and produces accurate box, compare, and vs outputs", async () => {
    const dir = makeTempDir("fm-f32-");
    const imgA = join(dir, "a.png");
    const imgB = join(dir, "b.png");
    const cmpOut = join(dir, "cmp.jpg");
    const vsOut = join(dir, "vs.jpg");

    await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 100, g: 120, b: 140 } } })
      .png()
      .toFile(imgA);
    await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 120, g: 120, b: 140 } } })
      .png()
      .toFile(imgB);

    const pyCheck = spawnSync(
      "python",
      [
        "-c",
        [
          "import sys, json, numpy as np",
          `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
          "import frame_metrics as fm",
          `b = fm.cmd_box(${JSON.stringify(imgA)}, '0,0,1,1', True)`,
          `c = fm.cmd_compare(${JSON.stringify(imgA)}, ${JSON.stringify(imgB)}, ${JSON.stringify(cmpOut)}, 4.0)`,
          `v = fm.cmd_vs(${JSON.stringify(imgA)}, ${JSON.stringify(imgB)}, ${JSON.stringify(vsOut)}, None, '0,0,0.5,0.5')`,
          "lin = fm._srgb_to_linear(np.array([[[0.5, 0.5, 0.5]]], dtype=np.float32))",
          "luma = fm._luma(np.array([[[100.0, 120.0, 140.0]]], dtype=np.float32))",
          "print(json.dumps({'box': b, 'cmp': c, 'vs': v, 'linDtype': str(lin.dtype), 'lumaDtype': str(luma.dtype)}))",
        ].join("\n"),
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(pyCheck.status).toBe(0);
    const res = JSON.parse(pyCheck.stdout);
    expect(res.linDtype).toBe("float32");
    expect(res.lumaDtype).toBe("float32");
    expect(res.box.meanRgb[0]).toBeCloseTo(100, 3);
    expect(res.cmp.changedPct).toBeCloseTo(100, 3);
    expect(res.vs.meanAbsDelta).toBeCloseTo(20 / 3, 1);
    expect(existsSync(cmpOut)).toBe(true);
    expect(existsSync(vsOut)).toBe(true);
  });

  test("deliver.py picture_cadence and sheet_view.py streaming probes match real MP4 metadata", () => {
    const dir = makeTempDir("stream-probe-");
    const vid = join(dir, "sample.mp4");
    const gen = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=green:s=64x64:d=0.5:r=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", vid],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(gen.status).toBe(0);

    const py = spawnSync(
      "python",
      [
        "-c",
        [
          "import sys, json",
          `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
          "import deliver, sheet_view",
          `info = deliver.probe(${JSON.stringify(vid)})`,
          `pic, _, _ = deliver.streams(info)`,
          `b = sheet_view.picture_bounds(${JSON.stringify(vid)}, pic, info['format'])`,
          `gap, varied, formats = deliver.picture_cadence(${JSON.stringify(vid)}, pic, b[1] - b[0], b[2])`,
          `aspects = sheet_view.sample_aspects(${JSON.stringify(vid)}, b[2], b[1] - b[0])`,
          `tb, stamps = sheet_view.decoded_picture_stamps(${JSON.stringify(vid)}, 'V:0')`,
          "print(json.dumps({'bounds': b, 'gap': gap, 'varied': varied, 'formats': len(formats), 'aspects': len(aspects), 'stamps': len(stamps)}))",
        ].join("\n"),
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(py.status).toBe(0);
    const out = JSON.parse(py.stdout);
    expect(out.formats).toBe(1);
    expect(out.varied).toBeNull();
    expect(out.aspects).toBe(5);
    expect(out.stamps).toBe(5);

    const earlyPy = spawnSync(
      "python",
      [
        "-c",
        [
          "import sys, json",
          `sys.path.insert(0, ${JSON.stringify(resolve(REVIEW_DIR, ".."))})`,
          `sys.path.insert(0, ${JSON.stringify(REVIEW_DIR)})`,
          "import sheet_view",
          "gen = sheet_view.stream_ffprobe_csv(['ffprobe', '-v', 'error', '-select_streams', 'V:0', '-show_packets', '-show_entries', 'packet=pts,duration,flags', '-of', 'csv=p=0', " + JSON.stringify(vid) + "], timeout=20, label='early')",
          "first = next(gen)",
          "gen.close()",
          "print(json.dumps({'firstLen': len(first)}))",
        ].join("\n"),
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(earlyPy.status).toBe(0);
    expect(JSON.parse(earlyPy.stdout).firstLen).toBeGreaterThanOrEqual(2);
  });

  test("sheet.py --ref builds side-by-side contact sheet from JPEG stills without temp pair round-trip", async () => {
    const dir = makeTempDir("sheet-ref-");
    mkdirSync(join(dir, "renders"), { recursive: true });
    const refVid = join(dir, "ref.mp4");
    const gen = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=0.6:r=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", refVid],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(gen.status).toBe(0);

    const stillPath = join(dir, "renders/still_0.2s.jpg");
    await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 220, g: 80, b: 80 } } })
      .jpeg({ quality: 92 })
      .toFile(stillPath);

    const outSheet = join(dir, "renders/vs.jpg");
    const run = spawnSync("python", [join(REVIEW_DIR, "sheet.py"), stillPath, "--ref", refVid, "--out", outSheet], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(run.status).toBe(0);
    expect(existsSync(outSheet)).toBe(true);
    const meta = await sharp(outSheet).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width ?? 0).toBeGreaterThan(800);
  }, 20_000);
});
