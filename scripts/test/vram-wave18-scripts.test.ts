import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MC } from "./mc.ts";

const ROOT = resolve(import.meta.dir, "../..");
const COMPRESS_TS = join(ROOT, "scripts/real-asset/compress.ts");

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeTinyMp4 = (outPath: string, width = 160, height = 90) => {
  const res = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=navy:s=${width}x${height}:r=10:d=0.6`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      outPath,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  expect(res.status, res.stderr).toBe(0);
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave18 scripts fixes", () => {
  test(
    "sheet, deliver, scenes and reference inspect say what broke and leave nothing half-made",
    () => {
      const dir = makeTemp("w18-broken-");
      const scratchRoot = join(dir, "tmp");
      mkdirSync(scratchRoot);
      mkdirSync(join(dir, "renders"));
      const whole = join(dir, "whole.mp4");
      makeTinyMp4(whole, 320, 240);
      const vid = join(dir, "renders/broken.mp4");
      const damaged = spawnSync(
        "ffmpeg",
        ["-v", "error", "-i", whole, "-c", "copy", "-bsf:v", "noise=amount=1", vid],
        { encoding: "utf8", timeout: 15_000 },
      );
      expect(damaged.status, damaged.stderr).toBe(0);
      const run = (...args: string[]) =>
        spawnSync(MC, args, {
          cwd: dir,
          env: { ...process.env, TEMP: scratchRoot, TMP: scratchRoot },
          encoding: "utf8",
          timeout: 15_000,
        });

      const sheet = run("sheet", vid, "0.2");
      expect([1, 2], sheet.stderr).toContain(sheet.status);
      expect(sheet.stderr).toMatch(/could not read frames from|is no video ffprobe can read/);
      const beside = run("sheet", whole, "0.2", "--compare", vid);
      expect([1, 2], beside.stderr).toContain(beside.status);

      expect(run("deliver", vid, "--youtube", "0-0.5").status).toBe(1);
      expect(readdirSync(join(dir, "renders"))).toEqual(["broken.mp4"]);

      const scenesOut = join(dir, "scenes-out");
      expect(run("scenes", vid, "--out", scenesOut, "--no-images").status).toBe(1);
      const scenes = JSON.parse(
        readFileSync(join(scenesOut, readdirSync(scenesOut)[0]!, "result.json"), "utf8"),
      ) as { status: string; error: string };
      expect(scenes.status).toBe("failed");
      expect(scenes.error).not.toBe("");

      const inspectOut = join(dir, "inspect-out");
      expect(run("reference", "inspect", vid, "--out", inspectOut).status).toBe(1);
      const index = JSON.parse(
        readFileSync(join(inspectOut, readdirSync(inspectOut)[0]!, "index.json"), "utf8"),
      ) as { visual: { status: string }; errors: string[] };
      expect(index.visual.status).toBe("failed");
      expect(index.errors.length).toBeGreaterThan(0);
      expect(readdirSync(scratchRoot)).toEqual([]);
    },
    60_000,
  );

  test(
    "a scratch folder of a KTX2 pack is gone when the process ends, also when it ends itself early",
    () => {
      const script = [
        `import { writeFileSync } from "node:fs";`,
        `import { join } from "node:path";`,
        `import { scratchDir } from ${JSON.stringify(COMPRESS_TS)};`,
        `const dirs = [scratchDir("ra-ktx2-"), scratchDir("ra-surf-ktx2-")];`,
        `writeFileSync(join(dirs[0], "temp.png"), "x");`,
        `console.log(JSON.stringify(dirs));`,
        `process.exit(143);`,
      ].join("\n");
      const run = spawnSync(process.execPath, ["-e", script], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(run.status, run.stderr).toBe(143);
      const dirs = JSON.parse(run.stdout) as string[];
      expect(dirs).toHaveLength(2);
      for (const dir of dirs) expect(existsSync(dir)).toBe(false);
    },
    20_000,
  );

  test(
    "reference compare removes remake-picture/ when worker fails after strip crop",
    () => {
      const dir = makeTemp("w18-ref-");
      mkdirSync(join(dir, "renders"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "w18-ref", "live-studio": { ratio: "16:9" } }),
      );
      const draft = join(dir, "renders/draft_video.mp4");
      makeTinyMp4(draft, 320, 220);

      const badRef = join(dir, "bad-ref.mp4");
      writeFileSync(badRef, "not a valid mp4");
      const outDir = join(dir, "out");

      const run = spawnSync(
        MC,
        ["reference", "compare", badRef, draft, "--out", outDir],
        { cwd: dir, encoding: "utf8", timeout: 15_000 },
      );
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain("without the draft's strip under it");
      const runs = readdirSync(outDir);
      expect(runs.length).toBe(1);
      expect(existsSync(join(outDir, runs[0]!, "remake-picture"))).toBe(false);
    },
    20_000,
  );
});
