import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeRenderEvidence } from "../../packages/live-studio/src/video.mjs";
import { mediaFixture } from "./media-fixture.mjs";
import { MC } from "./mc.ts";

const media = mediaFixture();

test("pace refuses spans, foreign/stale videos, and invalid cuts, while sorting unsorted cuts", () => {
  const dir = mkdtempSync(join(tmpdir(), "pace-"));
  try {
    mkdirSync(join(dir, "src"));
    mkdirSync(join(dir, "renders/chunks"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "");
    writeFileSync(join(dir, "package.json"), "{}");
    const clip = ["testsrc2=s=64x36:r=30:d=2", "-pix_fmt", "yuv420p"];
    media(join(dir, "renders/draft_video.mp4"), ["-f", "lavfi", "-i", ...clip]);
    media(join(dir, "renders/span_40-44.mp4"), ["-f", "lavfi", "-i", ...clip]);
    media(join(dir, "renders/youtube_preview.mp4"), ["-f", "lavfi", "-i", ...clip]);
    media(join(dir, "renders/still_1s.jpg"), ["-f", "lavfi", "-i", "color=c=gray:s=64x36", "-frames:v", "1"]);

    const run = (video: string, cuts = "[1]") => {
      const cutsPath = join(dir, "renders/cuts.json");
      writeFileSync(cutsPath, cuts);
      utimesSync(cutsPath, 1000, 1000);
      return spawnSync(MC, ["pace", video], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: dir },
      });
    };

    expect(run("renders/span_40-44.mp4").status).toBe(2);
    expect(run("renders/youtube_preview.mp4").status).toBe(2);
    expect(run("renders/still_1s.jpg").status).toBe(2);
    expect(run("renders/draft_video.mp4", "[-2]").status).toBe(1);

    const sorted = run("renders/draft_video.mp4", "[1.5, 0.5]");
    expect(sorted.status).toBe(0);
    expect(sorted.stdout).toMatch(/longest: 0\.50-1\.50 \(1\.00 s\)/);

    writeRenderEvidence(join(dir, "renders/draft_video.mp4"), { cuts: [1], runsOn: [1] });
    expect(run("renders/draft_video.mp4").stdout).toMatch(/first 30 s: .*no cut/);
    rmSync(join(dir, "renders/draft_video.mp4.review.json"));

    utimesSync(join(dir, "renders/draft_video.mp4"), 1000, 1000);
    expect(run("renders/draft_video.mp4", "[1]").status).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
