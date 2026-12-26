import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { cameraAt, FPS, markerFrames, markerVideo, tableShot, testVideo } from "./pinhole.mjs";

const MEDIA = fileURLToPath(new URL("../../dist/bin/media.exe", import.meta.url));
/** The folder of the run that `media camera` made for these words. */
const solved = (video, shot, out) => {
  const run = spawnSync(MEDIA, ["camera", "solve", video, "--shot", shot, "--out", out], {
    encoding: "utf8",
    timeout: 120000,
  });
  expect(run.status, run.stdout + run.stderr).toBe(0);
  return JSON.parse(run.stdout).folder;
};

test(
  "camera solve recovers known camera path and lens with subpixel reprojection",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "camera-solve-"));
    try {
      const video = join(dir, "ref.mkv");
      const made = spawnSync("ffmpeg", [...testVideo, video], { encoding: "utf8", timeout: 10000 });
      expect(made.status, made.stderr).toBe(0);
      writeFileSync(join(dir, "shot.json"), JSON.stringify(tableShot()));
      const out = solved(video, join(dir, "shot.json"), join(dir, "out"));
      const report = JSON.parse(readFileSync(join(out, "solve.json"), "utf8"));
      expect(report.fov).toBeCloseTo(40, 0);
      expect(report.summary.solved).toBe(13);
      expect(report.frames.find((r) => r.frame === 6).err).toBeLessThan(0.5);
      const key = report.keys.find((k) => k.t === +(6 / FPS).toFixed(4));
      expect(key.p[0]).toBeCloseTo(cameraAt(6).c[0], 1);
      expect(key.p[1]).toBeCloseTo(1.6, 1);
      expect(key.p[2]).toBeCloseTo(-2.5, 1);
      expect(existsSync(join(out, "sheet.jpg"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  150000,
);

test(
  "camera solve tracks points smoothly across frames between sparse keyed seconds",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "camera-solve-track-"));
    try {
      const video = join(dir, "dots.mkv");
      const made = spawnSync("ffmpeg", [...markerVideo, video], {
        input: markerFrames(0.08),
        encoding: "utf8",
        timeout: 20000,
      });
      expect(made.status, made.stderr).toBe(0);
      writeFileSync(
        join(dir, "shot.json"),
        JSON.stringify(tableShot({ frames: [0, 12], track: true, shake: 0.08 })),
      );
      const out = solved(video, join(dir, "shot.json"), join(dir, "out"));
      const report = JSON.parse(readFileSync(join(out, "solve.json"), "utf8"));
      expect(report.summary.solved).toBe(13);
      const off = report.keys.map((k, frame) =>
        Math.hypot(...k.p.map((v, i) => v - cameraAt(frame, 0.08).c[i])),
      );
      expect(Math.max(...off)).toBeLessThan(0.01);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  150000,
);
