import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { countWarnings, findAutoVideo, summarizeFailure } from "../review/qc.ts";
import { mediaFixture } from "./media-fixture.mjs";

const QC = fileURLToPath(new URL("../review/qc.ts", import.meta.url));
const media = mediaFixture();

const runQc = (args, opts = {}) =>
  spawnSync("bun", [QC, ...args], {
    cwd: opts.cwd ?? process.cwd(),
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, ...opts.env },
  });

const makePng = (outPath, drawScript) => {
  const r = spawnSync(
    "python",
    ["-c", `from PIL import Image, ImageDraw; import sys\n${drawScript}\nimg.save(sys.argv[1])`, outPath],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(r.status).toBe(0);
};

const greyReference = (dir, draw = "") => {
  const frames = spawnSync(
    "python",
    [
      "-c",
      `from PIL import Image, ImageDraw; import sys\nfor n in range(30):\n  img = Image.new('RGB', (90, 160), (n * 8,) * 3)\n${draw.replace(/^/gm, "  ")}\n  img.save(f"{sys.argv[1]}/ref_{n:03d}.png")`,
      dir,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(frames.stderr).toBe("");
  const video = join(dir, "ref.mkv");
  const r = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-framerate", "30", "-i", join(dir, "ref_%03d.png"), "-c:v", "ffv1", video],
    { encoding: "utf8", timeout: 30_000 },
  );
  expect(r.status).toBe(0);
  return video;
};

const checker =
  "d = ImageDraw.Draw(img)\nfor x in range(0, 90, 6):\n  for y in range(0, 160, 6):\n    if (x + y) // 6 % 2 == 0: d.rectangle([x, y, x + 2, y + 2], fill=(255, 255, 255))";

test("qc box and compare measure RGB, Rec.709 luma, normalized boxes, and changed pixel deltas", () => {
  const dir = mkdtempSync(join(tmpdir(), "qc-box-cmp-"));
  try {
    const patch = join(dir, "patch.png");
    makePng(
      patch,
      "img = Image.new('RGB', (100, 100), (0, 0, 0))\nd = ImageDraw.Draw(img)\nd.rectangle([50, 0, 99, 49], fill=(128, 128, 128))\nd.rectangle([50, 50, 99, 99], fill=(255, 255, 255))",
    );
    const gray = JSON.parse(runQc(["box", patch, "50,0,50,50", "--json"]).stdout);
    expect(gray.meanRgb).toEqual([128, 128, 128]);
    expect(Math.abs(gray.linearLuma.mean - ((128 / 255 + 0.055) / 1.055) ** 2.4)).toBeLessThan(1e-4);

    const norm = JSON.parse(runQc(["box", patch, "0.5,0,0.5,1", "--norm", "--json"]).stdout);
    expect(norm.box).toMatchObject({ x: 50, w: 50, h: 100 });
    expect(norm.dynamicRange.wcagContrastRatio).toBeGreaterThan(3);

    const before = join(dir, "before.png");
    const after = join(dir, "after.png");
    const diff = join(dir, "diff.png");
    makePng(before, "img = Image.new('RGB', (100, 100), (20, 40, 60))");
    makePng(after, "img = Image.new('RGB', (100, 100), (20, 40, 60))\nImageDraw.Draw(img).rectangle([0, 0, 24, 99], fill=(120, 140, 160))");
    const cmp = JSON.parse(runQc(["compare", before, after, "--out", diff, "--threshold", "4", "--json"]).stdout);
    expect(cmp.changedPixels).toBe(2500);
    expect(cmp.maxDelta).toBe(100);
    expect(existsSync(diff)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

test("qc vs measures batch luma, region sharpness/RGB, and refuses past-EOF seconds", () => {
  const dir = mkdtempSync(join(tmpdir(), "qc-vs-"));
  try {
    const video = greyReference(dir, checker);
    const oursA = join(dir, "a.jpg");
    const oursB = join(dir, "b.png");
    makePng(oursA, "img = Image.new('RGB', (90, 160), (48, 48, 48))");
    makePng(
      oursB,
      `img = Image.new('RGB', (180, 320), (0, 0, 0))\n${checker.replaceAll("90", "180").replaceAll("160", "320")}\nfrom PIL import ImageFilter\nimg = img.filter(ImageFilter.GaussianBlur(4))`,
    );

    const manifest = join(dir, "jobs.json");
    writeFileSync(manifest, JSON.stringify({ video, pictureHeight: 160, jobs: [{ image: oursA, at: 0.2, out: join(dir, "out_a.jpg") }] }));
    const batch = JSON.parse(runQc(["vs", "--batch", manifest, "--json"]).stdout);
    expect(batch[0].reference.frame).toBe(6);

    const reg = JSON.parse(runQc(["vs", video, oursB, "--at", "0.2", "--region", "0.25,0.25,0.5,0.5", "--json"]).stdout);
    expect(reg.sharpnessRatio).toBeLessThan(0.5);
    expect(reg.region.sharpnessRatio).toBeLessThan(0.5);

    expect(runQc(["vs", video, oursA, "--at", "5"]).status).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("qc motion, text, --strict gates, sync, malformed cam.json, and cross-film resolution", () => {
  const root = mkdtempSync(join(tmpdir(), "qc-suite-"));
  try {
    const dir = join(root, "film-a");
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "sound"), { recursive: true });
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 10;");
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
    writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [{ from: 0, to: 2, rate: 4 }] }));
    writeFileSync(
      join(dir, "src/timeline/text.json"),
      JSON.stringify({
        preset: "zack-d-films",
        items: [
          { kind: "text", from: 0, to: 2, size: 28, text: "Read this caption" },
          { kind: "text", from: 0, to: 2, size: 16, text: "Label", read: false },
        ],
      }),
    );
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { camTimeline: "src/timeline/cam.json", textTimeline: "src/timeline/text.json", timingTimeline: "src/timeline/timing.json" } }),
    );
    writeFileSync(
      join(dir, "src/timeline/cam.json"),
      JSON.stringify([
        { t: 0, p: [0, 1, 0], l: [0, 1, -5], fov: 60 },
        { t: 4, p: [0, 1, 0], l: [0, 1, -5], fov: 60 },
        { t: 5, p: [0, 1, 0], l: [5.958767, 1, -4.195498], fov: 25 },
      ]),
    );

    const motion = JSON.parse(runQc(["motion", "--json"], { cwd: dir, env: { LIVE_PROJECT: dir } }).stdout);
    expect(motion.turnPeak.v).toBeGreaterThan(50);
    expect(motion.fovPeak.v).toBeGreaterThan(25);
    expect(runQc(["--checks", "cam-motion,text", "--strict", "--json"], { cwd: dir, env: { LIVE_PROJECT: dir } }).status).toBe(1);
    expect(runQc(["--checks", "forensics,cam-motion", "--json"], { cwd: tmpdir(), env: { LIVE_PROJECT: "" } }).status).toBe(2);

    const wav = join(dir, "sound/mix.wav");
    media(wav, ["-f", "lavfi", "-i", "anoisesrc=d=2:r=48000:color=pink:amplitude=0.15:seed=42", "-ac", "2", "-ar", "48000"]);
    media(join(dir, "renders/draft.mp4"), [
      "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-i", wav,
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-shortest",
    ]);
    const syncRun = runQc(["--checks", "probe,sync", "--json"], { cwd: dir, env: { LIVE_PROJECT: dir } });
    expect(syncRun.status).toBe(0);
    expect(JSON.parse(syncRun.stdout).checks.map((c) => c.status)).toEqual(["pass", "pass"]);

    writeFileSync(join(dir, "src/timeline/cam.json"), "{bad json");
    expect(runQc(["motion"], { cwd: dir, env: { LIVE_PROJECT: dir } }).status).toBe(2);
    expect(runQc(["--checks", "cam-motion", "--json"], { cwd: dir, env: { LIVE_PROJECT: dir } }).status).toBe(1);

    const filmB = join(root, "film-b");
    mkdirSync(join(filmB, "src/timeline"), { recursive: true });
    mkdirSync(join(filmB, "renders"), { recursive: true });
    writeFileSync(join(filmB, "package.json"), JSON.stringify({ "live-studio": {} }));
    writeFileSync(join(filmB, "src/timeline/cam.json"), JSON.stringify([{ t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 60 }, { t: 2, p: [0, 1, 5], l: [0, 1, 0], fov: 60 }]));
    media(join(filmB, "renders/draft.mp4"), ["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=1", "-pix_fmt", "yuv420p"]);
    const cross = JSON.parse(runQc([join(filmB, "renders/draft.mp4"), "--checks", "cam-motion", "--json"], { cwd: dir, env: { LIVE_PROJECT: dir } }).stdout);
    expect(cross.film).toBe(filmB);
    expect(cross.checks[0].status).toBe("pass");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 25_000);

test("countWarnings, summarizeFailure, findAutoVideo priority, and broken .venv fallback", () => {
  expect(countWarnings({ flags: [{ severity: "fail" }, { severity: "warn" }, { severity: "warn" }] })).toBe(2);
  expect(summarizeFailure({ flags: [{ severity: "warn", note: "w" }, { severity: "fail", note: "clipped" }] }, "fb")).toBe("failed: clipped");

  const dir = mkdtempSync(join(tmpdir(), "qc-auto-venv-"));
  try {
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(join(dir, "renders/draft_video.mp4"), "x");
    writeFileSync(join(dir, "renders/final.mp4"), "x");
    expect(findAutoVideo(dir)).toMatch(/final\.mp4$/);

    expect(spawnSync("python", ["-c", "import venv, sys; venv.create(sys.argv[1], with_pip=False)", join(dir, ".venv")], { timeout: 20_000 }).status).toBe(0);
    const imgPath = join(dir, "px.png");
    makePng(imgPath, "img = Image.new('RGB', (20, 20), (10, 20, 30))");
    const box = runQc(["box", imgPath, "0,0,10,10", "--json"], { cwd: dir, env: { PYTHON: "", CINETIC_PYTHON: "", VIRTUAL_ENV: "" } });
    expect(box.status).toBe(0);
    expect(JSON.parse(box.stdout).meanRgb).toEqual([10, 20, 30]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 25_000);
