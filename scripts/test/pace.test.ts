import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeRenderEvidence } from "../../packages/live-studio/src/video.mjs";
import { newPictures, paceReport } from "../review/pace.ts";
import { mediaFixture } from "./media-fixture.mjs";

const PACE = fileURLToPath(new URL("../review/pace.ts", import.meta.url));
const media = mediaFixture();
const W = 8,
  H = 6;
const flat = (v: number) => new Uint8Array(W * H).fill(v);

test("newPictures detects cuts, gradual accumulated diffs, and cuts between samples", () => {
  const gradual = [
    ...Array.from({ length: 10 }, () => flat(0)),
    ...Array.from({ length: 6 }, (_, k) => {
      const f = flat(0);
      f.fill(255, 0, (k + 1) * W);
      return f;
    }),
    ...Array.from({ length: 14 }, () => flat(255)),
  ];
  expect(newPictures(gradual, 10, [2.5])).toEqual([0, 1.1, 1.3, 1.5, 2.5]);
  const same = Array.from({ length: 15 }, () => flat(0));
  expect(newPictures(same, 10, [0, 1.004, 1.065, 1.093, 1.453, 1.5])).toEqual([
    0, 1.004, 1.065, 1.093, 1.453,
  ]);
});

test("paceReport flags holds under narration and distinguishes Shorts first-3s vs film metrics", () => {
  const film = paceReport({
    length: 40,
    cuts: [5, 25],
    news: [0, 5, 25, 26, 28, 31, 33, 35, 37],
    words: [
      { w: "the", s: 10, e: 10.2 },
      { w: "door", s: 10.3, e: 10.6 },
      { w: "opens.", s: 10.7, e: 11.2 },
    ],
    hold: 8,
  }).join("\n");
  expect(film).toMatch(/longest: 5\.00-25\.00 \(20\.00 s\)/);
  expect(film).toMatch(/HOLD 5\.00-25\.00 \(20\.0 s\)[^\n]*"the door opens\."/);
  expect(film).toMatch(/first 30 s: 4 new pictures, the first cut at 5\.00/);

  const short = paceReport({
    length: 30,
    cuts: [],
    news: [0, 6.9],
    words: [{ w: "listen", s: 6.7, e: 7.4 }],
    hold: 5,
    short: true,
  }).join("\n");
  expect(short).toMatch(/popular Shorts/);
  expect(short).toMatch(/first 3 s: 0 new pictures, the picture first changes at 6\.90/);
  expect(short).not.toMatch(/first 30 s|popular films/);
});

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
      return spawnSync("bun", [PACE, video], {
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
