import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { listCompareVideos, probeCompareVideo } from "../../packages/live-studio/src/compare-videos.mjs";
import { readRenderEvidence, renderIdentity } from "../../packages/live-studio/src/video.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const REFERENCE = join(ROOT, "scripts/review/reference.mjs");

const run = (cwd, args, env = process.env) =>
  spawnSync(process.execPath, [REFERENCE, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 25_000,
  });

const makeVideo = (file, filter, audioFreq = 0) => {
  const args = ["-v", "error", "-y", "-f", "lavfi", "-i", filter];
  if (audioFreq > 0) {
    const dur = filter.match(/:d=([0-9.]+)/)?.[1] ?? "1";
    args.push("-f", "lavfi", "-i", `sine=f=${audioFreq}:d=${dur}`);
  }
  args.push("-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p");
  if (audioFreq > 0) args.push("-c:a", "aac");
  args.push(file);
  const res = spawnSync("ffmpeg", args, { encoding: "utf8", timeout: 15_000 });
  expect(res.status, res.stderr).toBe(0);
};

const reportFile = (res, baseDir) => {
  const txt = `${res.stdout}\n${res.stderr}`;
  const arrow = txt.match(/^→\s*(.+?\.md)\s*$/m)?.[1]?.trim();
  if (arrow) return resolve(baseDir, arrow.replace(/\.md$/, ".json"));
  const reportsDir = txt.match(/Reports:\s*(.+)$/m)?.[1]?.trim();
  if (reportsDir && existsSync(reportsDir)) {
    const jsonName = readdirSync(reportsDir).find((f) => f.endsWith(".json"));
    if (jsonName) return join(reportsDir, jsonName);
  }
  const studyPath = txt.match(/([^\s"']+study\.json)/)?.[1];
  if (studyPath) return studyPath;
  throw new Error(`No report path in output:\n${res.stdout}\n${res.stderr}`);
};

test("reference CLI help and invalid arguments exit 2 without writing", () => {
  const dir = mkdtempSync(join(tmpdir(), "ref-cli-"));
  try {
    expect(run(dir, ["--help"]).status).toBe(0);
    for (const args of [
      [],
      ["study"],
      ["compare", "a.mp4"],
      ["study", "missing.mp4"],
      ["study", "a.mp4", "--minutes", "0"],
      ["study", "a.mp4", "--typo"],
      ["timecode", "--unknown"],
      ["sidebyside", "a.mp4"],
    ]) {
      expect(run(dir, args).status).toBe(2);
    }
    expect(run(dir, ["timecode", "--help"]).stdout).not.toContain("--allow-no-blur");
    expect(existsSync(join(dir, "renders"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reference frames exports timecoded batches, strips draft bars, validates span windows, and warns on --samples 1", () => {
  const dir = mkdtempSync(join(tmpdir(), "ref-frames-"));
  try {
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "draft", "live-studio": { ratio: "16:9" } }));
    const draft = join(dir, "renders/draft_video.mp4");
    makeVideo(draft, "color=c=navy:s=320x220:r=10:d=1");
    const st = statSync(draft);
    writeFileSync(`${draft}.review.json`, JSON.stringify({ size: st.size, mtimeMs: Math.trunc(st.mtimeMs), samples: 1 }));

    const out = join(dir, "batches");
    const res = run(dir, ["frames", draft, "--fps", "5", "--label", "OURS", "--out", out]);
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(res.stderr).toContain("--samples 1");
    const [runDir] = readdirSync(out);
    const images = readFileSync(join(out, runDir, "list.txt"), "utf8").trim().split("\n");
    expect(images).toHaveLength(5);
    expect(images.every((f) => existsSync(f))).toBe(true);
    const dims = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", images[0]],
      { encoding: "utf8" },
    );
    expect(dims.stdout.trim()).toBe("320x208");

    const span = join(dir, "renders/span_10-12.mp4");
    makeVideo(span, "color=c=navy:s=160x90:r=10:d=1");
    const badRange = run(dir, ["frames", span, "--range", "0,1", "--fps", "5", "--out", out]);
    expect(badRange.status).toBe(2);
    expect(badRange.stderr).toContain("outside the video window");

    const relistImgs = ["f000021.jpg", "f000022.jpg", "f000023.jpg"].map((name) => join(dir, name));
    for (const img of relistImgs) writeFileSync(img, "existing frame");
    const relistSrc = join(dir, "list-002.txt");
    writeFileSync(relistSrc, relistImgs.join("\r\n") + "\r\n");
    const relisted = run(dir, ["frames", "--relist", relistSrc, "--batch-size", "2"]);
    expect(relisted.status, relisted.stdout + relisted.stderr).toBe(0);
    expect(
      relisted.stdout
        .split(/\r?\n/)
        .filter((line) => /list-\d+\.txt$/.test(line))
        .map((file) => readFileSync(file, "utf8").trim().split("\n")),
    ).toEqual([relistImgs.slice(0, 2), relistImgs.slice(2)]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("reference study detects cuts, keeps prior reports, and compare avoids claiming quality pass", () => {
  const dir = mkdtempSync(join(tmpdir(), "ref-study-"));
  try {
    const video = join(dir, "clip with spaces.mkv");
    expect(
      spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=black:s=128x72:r=30:d=2,drawbox=color=white:t=fill:enable='gte(t,1)'",
          "-c:v",
          "ffv1",
          video,
        ],
        { encoding: "utf8", timeout: 10_000 },
      ).status,
    ).toBe(0);
    const s1 = run(dir, ["study", video]);
    expect(s1.status, s1.stdout + s1.stderr).toBe(0);
    expect(JSON.parse(readFileSync(reportFile(s1, dir), "utf8")).picture.cuts).toEqual([{ at: 1, frame: 30 }]);
    const s2 = run(dir, ["study", video]);
    expect(s2.status).toBe(0);
    expect(reportFile(s2, dir)).not.toBe(reportFile(s1, dir));

    const compare = run(dir, ["compare", video, video, "--out", join(dir, "comparison output")]);
    expect([0, 1]).toContain(compare.status);
    expect(compare.stdout + compare.stderr).toMatch(/not a quality gate/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("reference timecode burns bar without mutating source and scales 1080x1920 to 720 unless --full", () => {
  const dir = mkdtempSync(join(tmpdir(), "ref-tc-"));
  try {
    mkdirSync(join(dir, "references"));
    const src = join(dir, "references/ref.mp4");
    makeVideo(src, "testsrc2=s=1080x1920:r=15:d=1", 440);
    const srcBytes = readFileSync(src);

    const defRes = run(dir, ["timecode", "references/ref.mp4"]);
    expect(defRes.status, defRes.stdout + defRes.stderr).toBe(0);
    expect(readFileSync(src)).toEqual(srcBytes);

    const out = join(dir, "renders/reference/ref_timecode.mp4");
    const dim = (f) =>
      spawnSync(
        "ffprobe",
        ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", f],
        { encoding: "utf8" },
      ).stdout.trim();
    const [w, h] = dim(out).split("x").map(Number);
    expect(w).toBe(720);
    expect(h).toBeGreaterThan(1280);

    const fullOut = join(dir, "full.mp4");
    expect(run(dir, ["timecode", src, "--full", "--out", fullOut]).status).toBe(0);
    const [fw, fh] = dim(fullOut).split("x").map(Number);
    expect(fw).toBe(1080);
    expect(fh).toBeGreaterThan(1920);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("reference sidebyside tiles portrait/landscape, preserves prior output on timeout/lock, cleans tmp, and indexes Studio catalog", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ref-sbs-"));
  const isolatedTmp = join(dir, "tmp");
  mkdirSync(isolatedTmp);
  try {
    mkdirSync(join(dir, "references"), { recursive: true });
    mkdirSync(join(dir, "renders"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "sbs-test", "live-studio": { ratio: "9:16" } }));

    const ref = join(dir, "references/ref.mp4");
    const draft = join(dir, "renders/draft.mp4");
    makeVideo(ref, "color=c=#cc2020:s=180x320:r=15:d=1", 440);
    makeVideo(draft, "color=c=#2040cc:s=180x356:r=15:d=1,drawbox=x=0:y=320:w=180:h=36:color=black:t=fill", 880);

    const audioHash = (f) =>
      spawnSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a", "-c", "copy", "-f", "md5", "-"], {
        encoding: "utf8",
      }).stdout.trim();

    const sbs = run(dir, ["sidebyside", "references/ref.mp4", "renders/draft.mp4"]);
    expect(sbs.status, sbs.stdout + sbs.stderr).toBe(0);
    expect(sbs.stdout).toMatch(/stripped draft bar/);
    expect(sbs.stdout).toMatch(/hstack REF \| OURS/);
    const outPath = "renders/reference/ref_vs_draft.mp4";
    const outAbs = join(dir, outPath);
    expect(readRenderEvidence(outAbs).compareOurs).toEqual({ path: "renders/draft.mp4", ...renderIdentity(draft) });
    expect(readRenderEvidence(outAbs).compareReferenceInput).toEqual({ path: "references/ref.mp4", ...renderIdentity(ref) });
    expect(audioHash(outAbs)).toBe(audioHash(draft));
    expect(listCompareVideos(dir).videos.find((v) => v.path === outPath)).toMatchObject({
      layout: "hstack",
      referencePath: "references/ref.mp4",
    });
    expect(await probeCompareVideo(dir, outPath)).toMatchObject({ ok: true, layout: "hstack" });

    const chunk = "renders/chunks/c0.mp4";
    mkdirSync(join(dir, "renders/chunks"));
    writeFileSync(join(dir, chunk), readFileSync(draft));
    expect(run(dir, ["sidebyside", "references/ref.mp4", chunk, "--short-edge", "144"]).status).toBe(0);
    expect(listCompareVideos(dir).videos.find((v) => v.path === "renders/reference/ref_vs_c0.mp4")?.staleReason).toBeUndefined();
    expect(listCompareVideos(dir).videos.find((v) => v.path === chunk)).toBeUndefined();
    writeFileSync(join(dir, chunk), readFileSync(outAbs));
    expect(listCompareVideos(dir).videos.find((v) => v.path === "renders/reference/ref_vs_c0.mp4")?.staleReason).toContain(chunk);

    const prevBytes = readFileSync(outAbs);
    const sidecar = `${outAbs}.review.json`;
    renameSync(sidecar, `${sidecar}.orig`);
    mkdirSync(sidecar);
    expect(run(dir, ["sidebyside", ref, draft, "--out", outAbs]).status).toBe(1);
    expect(readFileSync(outAbs).equals(prevBytes)).toBe(true);

    const longClip = join(dir, "long.mp4");
    expect(
      spawnSync("ffmpeg", ["-v", "error", "-stream_loop", "120", "-i", ref, "-c", "copy", longClip], {
        encoding: "utf8",
      }).status,
    ).toBe(0);
    const keepOut = join(dir, "kept.mp4");
    writeFileSync(keepOut, "prior-bytes");
    const timedOut = run(
      dir,
      ["sidebyside", longClip, longClip, "--out", keepOut, "--minutes", "0.01"],
      { ...process.env, TEMP: isolatedTmp, TMP: isolatedTmp, TMPDIR: isolatedTmp },
    );
    expect(timedOut.status).toBe(1);
    expect(readFileSync(keepOut, "utf8")).toBe("prior-bytes");
    expect(readdirSync(isolatedTmp)).toEqual([]);

    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "sbs-test", "live-studio": { ratio: "16:9" } }));
    const span = join(dir, "renders/span_2-3.mp4");
    makeVideo(span, "color=c=#2040cc:s=320x180:r=15:d=1", 880);
    const spanRef = join(dir, "references/land_ref.mp4");
    makeVideo(spanRef, "color=c=#cc2020:s=320x180:r=15:d=4", 440);
    const stSpan = statSync(span);
    writeFileSync(`${span}.review.json`, JSON.stringify({ size: stSpan.size, mtimeMs: Math.trunc(stSpan.mtimeMs), samples: 1, start: 2 }));
    const autoOut = join(dir, "renders/reference/auto_sbs.mp4");
    const blocked = run(dir, ["sidebyside", spanRef, span, "--audio", "ref", "--out", autoOut]);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain("render clip --span 2,3 --samples 8");
    expect(existsSync(autoOut)).toBe(false);
    const allowed = run(dir, ["sidebyside", spanRef, span, "--audio", "ref", "--out", autoOut, "--allow-no-blur"]);
    expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0);
    expect(listCompareVideos(dir).videos.find((v) => v.path === "renders/reference/auto_sbs.mp4")).toMatchObject({ startSec: 2, layout: "vstack" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
