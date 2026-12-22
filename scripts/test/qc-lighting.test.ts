import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeRenderEvidence } from "../../packages/live-studio/src/video.mjs";

const QC = fileURLToPath(new URL("../review/qc.ts", import.meta.url));

function runQc(args: string[], cwd?: string) {
  return spawnSync("bun", [QC, ...args], {
    cwd: cwd ?? process.cwd(),
    encoding: "utf8",
    timeout: 30_000,
  });
}

function ffmpegGenerate(outPath: string, args: string[]) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args, outPath], {
    encoding: "utf8",
    timeout: 20_000,
  });
  expect(r.status).toBe(0);
}

test("qc lighting subcommand evaluates still images for balanced, AgX glare hotspot, and flat washout", () => {
  const dir = mkdtempSync(join(tmpdir(), "qc-lighting-stills-"));
  try {
    const clean = join(dir, "clean.png");
    const glare = join(dir, "glare.png");
    const flat = join(dir, "flat.png");

    ffmpegGenerate(clean, [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x282828:s=180x180:d=1,drawbox=x=0:y=60:w=180:h=120:color=0xb4b4b4:t=fill",
      "-frames:v",
      "1",
    ]);
    ffmpegGenerate(glare, [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x303030:s=180x180:d=1,drawbox=x=0:y=90:w=180:h=90:color=0xa8a8a8:t=fill,drawbox=x=60:y=0:w=60:h=60:color=0xf6f6f6:t=fill",
      "-frames:v",
      "1",
    ]);
    ffmpegGenerate(flat, [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x787878:s=180x180:d=1",
      "-frames:v",
      "1",
    ]);

    const cleanRes = runQc(["lighting", clean, "--json"]);
    expect(cleanRes.status).toBe(0);
    const cleanJson = JSON.parse(cleanRes.stdout);
    expect(cleanJson.status).toBe("pass");
    expect(cleanJson.findings).toEqual([]);

    const glareRes = runQc(["lighting", glare, "--json"]);
    expect(glareRes.status).toBe(1);
    const glareJson = JSON.parse(glareRes.stdout);
    expect(glareJson.status).toBe("fail");
    expect(glareJson.findings[0].kind).toBe("blown-highlights");
    expect(glareJson.findings[0].region.label).toBe("top-center");

    const flatRes = runQc(["lighting", flat, "--json"]);
    expect(flatRes.status).toBe(1);
    const flatJson = JSON.parse(flatRes.stdout);
    expect(flatJson.findings.some((f: { kind: string }) => f.kind === "flat-contrast")).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("qc --checks lighting catches intra-shot lighting jumps on video and exempts known cuts", () => {
  const dir = mkdtempSync(join(tmpdir(), "qc-lighting-video-"));
  try {
    const jumpVid = join(dir, "jump.mp4");
    ffmpegGenerate(jumpVid, [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x1e1e1e:s=160x90:r=15:d=2,drawbox=x=0:y=45:w=160:h=45:color=0x555555:t=fill[a];color=c=0x606060:s=160x90:r=15:d=2,drawbox=x=0:y=45:w=160:h=45:color=0xc8c8c8:t=fill[b];[a][b]overlay=enable='gte(t,1)'",
      "-pix_fmt",
      "yuv420p",
    ]);

    const failRun = runQc([jumpVid, "--checks", "lighting", "--json"]);
    expect(failRun.status).toBe(1);
    const failJson = JSON.parse(failRun.stdout);
    expect(failJson.checks[0].id).toBe("lighting");
    expect(failJson.checks[0].status).toBe("fail");
    expect(
      failJson.checks[0].details.findings.some(
        (f: { kind: string }) => f.kind === "lighting-jump",
      ),
    ).toBe(true);

    const cutRun = runQc(["lighting", jumpVid, "--cuts", "1.0", "--json"]);
    expect(cutRun.status).toBe(0);
    const cutJson = JSON.parse(cutRun.stdout);
    expect(cutJson.status).toBe("pass");

    const draft = join(dir, "renders/draft_video.mp4");
    mkdirSync(join(dir, "renders"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/scene.ts"), "");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { ratio: "16:9" } }));
    copyFileSync(jumpVid, draft);
    const verdict = (runsOn: number[]) => {
      writeRenderEvidence(draft, { cuts: [1], runsOn });
      return JSON.parse(runQc([draft, "--checks", "lighting", "--json"]).stdout).checks[0].status;
    };
    expect(verdict([])).toBe("pass");
    expect(verdict([1])).toBe("fail");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
