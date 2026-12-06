import { afterAll, describe, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createApi } from "../src/api.mjs";
import {
  compareHitForPoint,
  inferCompareLayout,
  pickDefaultLiteVideo,
} from "../src/compare-video-meta.ts";
import {
  classifyCompareVideo,
  compareVideosFingerprint,
  listCompareVideos,
  resolveCompareVideoFile,
} from "../src/compare-videos.mjs";
import { openFilm } from "../src/film.mjs";
import { renderIdentity, writeRenderEvidence } from "../src/video.mjs";

const STUDIO = resolve(import.meta.dir, "..");
const tempDirs = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const makeTempDir = (prefix = "studio-compare-videos-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeVideoFile = (outPath, { size = "320x180", withAudio = true } = {}) => {
  const args = [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x2244aa:s=${size}:r=24:d=1`,
    ...(withAudio
      ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "aac", "-b:a", "64k"]
      : []),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-t",
    "1",
    outPath,
  ];
  const res = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr}`);
};

describe("compare video discovery, layout inference, and hit labeling", () => {
  test("discovers, sorts newest compare first, falls back to render, and ignores internal folders", () => {
    const empty = makeTempDir();
    writeFileSync(join(empty, "package.json"), JSON.stringify({ name: "empty-film" }));
    assert.deepEqual(listCompareVideos(empty), {
      videos: [],
      defaultPath: null,
      canBuild: { ref: null, ours: null },
    });

    const dir = makeTempDir();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "portrait-film", "live-studio": { ratio: "9:16" } }),
    );
    for (const d of [
      "renders/reference",
      "renders/live",
      "renders/chunks",
      "renders/review_abc",
      "references",
    ]) {
      mkdirSync(join(dir, d), { recursive: true });
    }
    for (const [rel, ts] of [
      ["renders/reference/v1_sbs.mp4", 1_700_000_100],
      ["renders/reference/v2_sbs.mp4", 1_700_000_200],
      ["renders/reference/ref_timecode.mp4", 1_700_000_300],
      ["renders/draft.mp4", 1_700_000_400],
      ["references/ref.mp4", 1_700_000_050],
      ["references/cat_vs_dog.mp4", 1_700_000_060],
      ["renders/live/video_small.mp4", 1_700_000_999],
      ["renders/chunks/c000.mp4", 1_700_000_999],
      ["renders/review_abc/clip.mp4", 1_700_000_999],
      ["renders/reference/.tmp_sbs.mp4", 1_700_000_999],
      ["renders/reference/v3_sbs.new.mp4", 1_700_000_999],
    ]) {
      writeFileSync(join(dir, rel), "mp4");
      utimesSync(join(dir, rel), ts, ts);
    }
    const res = listCompareVideos(dir);
    assert.equal(res.defaultPath, "renders/reference/v2_sbs.mp4");
    assert.deepEqual(
      res.videos.map((v) => v.path),
      [
        "renders/reference/v2_sbs.mp4",
        "renders/reference/v1_sbs.mp4",
        "renders/draft.mp4",
        "renders/reference/ref_timecode.mp4",
        "references/cat_vs_dog.mp4",
        "references/ref.mp4",
      ],
    );
    assert.deepEqual(res.canBuild, { ref: "references/ref.mp4", ours: "renders/draft.mp4" });
    assert.equal(classifyCompareVideo("references/GTA6_vs_GTA5.MP4"), "reference");

    const ls = makeTempDir();
    writeFileSync(
      join(ls, "package.json"),
      JSON.stringify({ name: "ls", "live-studio": { ratio: "16:9" } }),
    );
    mkdirSync(join(ls, "renders"), { recursive: true });
    writeFileSync(join(ls, "renders/draft.mp4"), "draft");
    assert.equal(listCompareVideos(ls).defaultPath, "renders/draft.mp4");
  });

  test("retains saved comparisons but prefers the current render when their input changes", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "renders/reference"), { recursive: true });
    mkdirSync(join(dir, "src"));
    const ours = "renders/draft.mp4";
    const saved = "renders/reference/saved.mp4";
    const legacy = "renders/reference/ref_vs_draft.mp4";
    for (const [path, time] of [
      [ours, 1000],
      [saved, 2000],
      [legacy, 3000],
    ]) {
      writeFileSync(join(dir, path), "video");
      utimesSync(join(dir, path), time, time);
    }
    writeRenderEvidence(join(dir, saved), {
      compareLayout: "hstack",
      compareOurs: {
        path: process.platform === "win32" ? "renders/DRAFT.mp4" : ours,
        ...renderIdentity(join(dir, ours)),
      },
    });
    const original = listCompareVideos(dir);
    assert.equal(original.defaultPath, legacy);
    assert.equal(original.videos.find((v) => v.path === saved).staleReason, undefined);
    const initial = compareVideosFingerprint(dir);

    writeFileSync(join(dir, "src/scene.ts"), "new scene");
    const edited = listCompareVideos(dir);
    assert.match(edited.videos.find((v) => v.path === saved).staleReason, /src\/scene\.ts/);
    assert.notEqual(compareVideosFingerprint(dir), initial);

    writeFileSync(join(dir, ours), "new render");
    const updated = listCompareVideos(dir);
    for (const path of [legacy, saved]) {
      assert.match(updated.videos.find((v) => v.path === path).staleReason, /draft\.mp4/);
      assert.equal(resolveCompareVideoFile(dir, path).ok, true);
    }
    assert.equal(updated.defaultPath, ours);
    assert.equal(pickDefaultLiteVideo(updated.videos), ours);
  });

  test("infers layout and describes compare pin hits with REF/OURS awareness", () => {
    assert.equal(inferCompareLayout("compare", 1444, 1414, "9:16"), "hstack");
    assert.equal(inferCompareLayout("compare", 1280, 1520, "16:9"), "vstack");
    assert.equal(inferCompareLayout("compare", 2560, 780, "16:9"), "hstack");
    assert.equal(inferCompareLayout("render", 1444, 1414, "9:16"), "single");
    assert.equal(compareHitForPoint(0.25, 0.5, "compare", "hstack").what, "REF · left");
    assert.equal(compareHitForPoint(0.75, 0.5, "compare", "hstack").what, "OURS · right");
    assert.equal(compareHitForPoint(0.5, 0.25, "compare", "vstack").what, "REF · top");
    assert.equal(compareHitForPoint(0.5, 0.75, "compare", "vstack").what, "OURS · bottom");
    assert.equal(compareHitForPoint(0.5, 0.5, "render", "single").what, "Render video");
  });

  test("rejects traversal, case-insensitive internal folders, dot files, non-video extensions, and symlink escapes", () => {
    const dir = makeTempDir();
    const outside = makeTempDir("outside-");
    mkdirSync(join(dir, "renders/reference"), { recursive: true });
    mkdirSync(join(dir, "renders/live"), { recursive: true });
    writeFileSync(join(dir, "renders/reference/v1_sbs.mp4"), "ok");
    writeFileSync(join(dir, "renders/reference/.hidden.mp4"), "hidden");
    writeFileSync(join(dir, "renders/live/video_small.mp4"), "internal");
    writeFileSync(join(dir, "renders/cuts.json"), "[]");
    writeFileSync(join(dir, ".env"), "SECRET=1");
    writeFileSync(join(outside, "secret.mp4"), "secret");

    assert.equal(resolveCompareVideoFile(dir, "renders/reference/v1_sbs.mp4").ok, true);
    for (const bad of [
      "",
      "../secret.mp4",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "renders/LIVE/video_small.mp4",
      "renders/reference/.hidden.mp4",
      "renders/cuts.json",
      "renders/reference/v1_sbs.mp4\0.mp4",
    ]) {
      assert.equal(resolveCompareVideoFile(dir, bad).ok, false, bad);
    }
    for (const [target, rel] of [
      [join(outside, "secret.mp4"), "renders/reference/escape_sbs.mp4"],
      [join(dir, ".env"), "renders/reference/env_sbs.mp4"],
      [join(dir, "renders/live/video_small.mp4"), "renders/reference/internal_sbs.mp4"],
    ]) {
      try {
        symlinkSync(target, join(dir, rel));
        assert.equal(resolveCompareVideoFile(dir, rel).ok, false);
      } catch {}
    }
    const dirLinkType = process.platform === "win32" ? "junction" : "dir";
    for (const [targetDir, linkDir, probeRel] of [
      [outside, "renders/escape_dir", "renders/escape_dir/secret.mp4"],
      [join(dir, "renders/live"), "renders/live_alias", "renders/live_alias/video_small.mp4"],
    ]) {
      symlinkSync(targetDir, join(dir, linkDir), dirLinkType);
      assert.equal(resolveCompareVideoFile(dir, probeRel).ok, false);
    }
  });

  test("classifies _timecode renders under renders/reference as reference and parses span filenames", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "renders/reference"), { recursive: true });
    for (const f of [
      "zack_clip_timecode.mp4",
      "v6_w1.mp4",
      "ref_vs_span_10-20.mp4",
      "compare_4.5-9.mp4",
      "compare_2026-11-24.mp4",
      "compare_16-9.mp4",
      "span_10-10.mp4",
    ]) {
      writeFileSync(join(dir, "renders/reference", f), "fake");
    }
    writeFileSync(join(dir, "renders/cmp_dive.mp4"), "fake");
    const byPath = new Map(listCompareVideos(dir).videos.map((v) => [v.path, v]));
    assert.equal(byPath.get("renders/reference/zack_clip_timecode.mp4")?.category, "reference");
    assert.equal(byPath.get("renders/reference/v6_w1.mp4")?.category, "compare");
    assert.equal(byPath.get("renders/cmp_dive.mp4")?.category, "compare");
    assert.equal(byPath.get("renders/reference/ref_vs_span_10-20.mp4")?.startSec, 10);
    assert.equal(byPath.get("renders/reference/compare_4.5-9.mp4")?.startSec, 4.5);
    for (const nonSpan of ["compare_2026-11-24.mp4", "compare_16-9.mp4", "span_10-10.mp4"]) {
      assert.equal(byPath.get(`renders/reference/${nonSpan}`)?.startSec, 0, nonSpan);
    }
  });
});

const makeApiFixture = ({ withRefs = true, withSound = true, wrapFilm = (f) => f } = {}) => {
  const dir = makeTempDir();
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  if (!withSound) {
    rmSync(join(dir, "src/sound.json"), { force: true });
    mkdirSync(join(dir, "renders/live"), { recursive: true });
    writeFileSync(join(dir, "renders/live/mix_dry.wav"), "");
    writeFileSync(join(dir, "renders/live/trials.json"), "{}");
  }
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "cmp-api-film", "live-studio": { ratio: "9:16" } }),
  );
  mkdirSync(join(dir, "renders/reference"), { recursive: true });
  if (withRefs) mkdirSync(join(dir, "references"), { recursive: true });
  const listeners = new Set();
  const events = [];
  const notify = (ev) => {
    events.push(ev);
    for (const fn of listeners) fn();
  };
  const waitCompareCount = (target) =>
    new Promise((resolve, reject) => {
      const has = () => events.filter((ev) => ev === "compare-videos").length >= target;
      if (has()) return resolve();
      const timer = setTimeout(() => {
        listeners.delete(onEv);
        reject(new Error(`Timed out at ${target}`));
      }, 4000);
      const onEv = () => {
        if (has()) {
          clearTimeout(timer);
          listeners.delete(onEv);
          resolve();
        }
      };
      listeners.add(onEv);
    });
  const film = openFilm(dir, { send: notify });
  const app = createApi(wrapFilm(film), {
    page: { dir, html: () => "<!doctype html><head></head>", error: () => null },
    events: new Set(),
    send: notify,
  });
  return { dir, film, app, events, waitCompareCount };
};

describe("/api/compare-videos endpoints", () => {
  test("returns video metadata for HEAD without opening the body stream", async () => {
    let opens = 0;
    const { dir, film, app } = makeApiFixture({
      wrapFilm: (f) => ({ ...f, openRead: (...args) => (opens++, f.openRead(...args)) }),
    });
    try {
      const path = "renders/draft.mp4";
      writeFileSync(join(dir, path), "video file fixture");
      const response = await app.request(`/api/compare-videos/file?path=${path}`, {
        method: "HEAD",
      });
      assert.deepEqual(
        [response.status, response.headers.get("content-length"), response.body, opens],
        [200, "18", null, 0],
      );
    } finally {
      film.stop();
    }
  });

  test("lists catalog, streams MP4/uppercase/WebM with 206 ranges/ETag, and rejects invalid ranges and paths", async () => {
    const { dir, film, app } = makeApiFixture();
    try {
      const sbs = "renders/reference/v1_sbs.mp4";
      const sbsFile = join(dir, sbs);
      makeVideoFile(sbsFile, { size: "360x352", withAudio: true });
      makeVideoFile(join(dir, "references/REF_UPPER.MP4"), { size: "180x320", withAudio: false });
      writeFileSync(join(dir, "renders/clip.webm"), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]));
      const reqFile = (p, init) => app.request(`/api/compare-videos/file?path=${p}`, init);
      const reqSbs = (headers) => reqFile(sbs, { headers });

      const listBody = await (await app.request("/api/compare-videos")).json();
      assert.equal(listBody.defaultPath, sbs);
      assert.equal(listBody.videos.length, 3);

      const fullRes = await reqFile(sbs);
      assert.equal(fullRes.status, 200);
      assert.equal(fullRes.headers.get("content-type"), "video/mp4");
      assert.equal(fullRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(
        (await reqFile("references/REF_UPPER.MP4")).headers.get("content-type"),
        "video/mp4",
      );
      assert.equal((await reqFile("renders/clip.webm")).headers.get("content-type"), "video/webm");

      const rangedRes = await reqSbs({ range: "bytes=0-127" });
      assert.equal(rangedRes.status, 206);
      assert.equal((await rangedRes.arrayBuffer()).byteLength, 128);

      const tag = fullRes.headers.get("etag");
      assert.equal((await reqSbs({ range: "bytes=0-127", "if-none-match": tag })).status, 304);
      assert.equal((await reqSbs({ range: "bytes=0-127", "if-range": '"old-video"' })).status, 200);

      const suffixRes = await reqSbs({ range: "bytes=-64" });
      assert.equal(suffixRes.status, 206);
      assert.deepEqual(
        Buffer.from(await suffixRes.arrayBuffer()),
        readFileSync(sbsFile).subarray(-64),
      );

      for (const badRange of ["bytes=-0", "bytes=99999999-"]) {
        assert.equal((await reqSbs({ range: badRange })).status, 416);
      }
      assert.equal((await reqSbs({ range: "bytes=0-10, 20-30" })).status, 200);
      assert.equal((await reqFile("../secret.mp4")).status, 400);
      assert.equal((await reqFile("renders/live/video_small.mp4")).status, 403);
      assert.equal((await reqFile("renders/reference/nope_sbs.mp4")).status, 404);

      const racingApp = createApi(
        {
          ...film,
          openRead: () => {
            throw Object.assign(new Error("unlinked"), { code: "ENOENT" });
          },
        },
        { page: { dir, html: () => "", error: () => null }, events: new Set(), send: () => {} },
      );
      assert.equal((await racingApp.request(`/api/compare-videos/file?path=${sbs}`)).status, 404);
    } finally {
      film.stop();
    }
  }, 60000);

  test("probes video dimensions, layout, and audio presence via ffprobe", async () => {
    const { dir, film, app } = makeApiFixture();
    try {
      makeVideoFile(join(dir, "renders/reference/v1_sbs.mp4"), {
        size: "360x352",
        withAudio: true,
      });
      makeVideoFile(join(dir, "renders/draft_video.mp4"), { size: "180x320", withAudio: false });
      const probedA = await (
        await app.request("/api/compare-videos/probe?path=renders/reference/v1_sbs.mp4")
      ).json();
      assert.deepEqual(
        [probedA.width, probedA.height, probedA.hasAudio, probedA.layout],
        [360, 352, true, "hstack"],
      );
      const probedS = await (
        await app.request("/api/compare-videos/probe?path=renders/draft_video.mp4")
      ).json();
      assert.deepEqual([probedS.hasAudio, probedS.layout], [false, "single"]);

      const audioOnly = join(dir, "renders/audio_only.mp4");
      spawnSync(
        "ffmpeg",
        [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=48000:cl=stereo",
          "-t",
          "0.5",
          "-c:a",
          "aac",
          audioOnly,
        ],
        { encoding: "utf8" },
      );
      assert.equal(
        (await app.request("/api/compare-videos/probe?path=renders/audio_only.mp4")).status,
        422,
      );
    } finally {
      film.stop();
    }
  }, 60000);

  test("validates NoteCompareVideo metadata on POST /api/notes and prints CLI notes metadata", async () => {
    const { dir, film, app } = makeApiFixture();
    try {
      const postNote = (id, path, noteExtra = {}, cmpExtra = {}) =>
        app.request("/api/notes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            note: {
              id,
              at: "2026-11-25T00:00:00Z",
              t: 12.4,
              time: "00:12.400",
              frame: 372,
              shot: 0,
              shotName: "Intro",
              text: "OURS head is higher than REF",
              done: false,
              ...noteExtra,
              compareVideo: { path, category: "compare", layout: "hstack", ...cmpExtra },
            },
          }),
        });

      for (const badPath of [
        "renders/v1_sbs.mp4\ninjected",
        "renders/x\x1b[31mv1.mp4",
        " renders/v1_sbs.mp4 ",
        "renders/../secret.mp4",
        "renders/live/video_small.mp4",
        "renders/not_a_video.txt",
      ])
        assert.equal((await postNote("badcmp1", badPath)).status, 400, badPath);
      const pin = { pin: { x: 0.74, y: 0.31, what: "OURS · right" } };
      assert.equal(
        (await postNote("cmpnote1", "renders/reference/v1_sbs.mp4", pin, { startSec: 10 })).status,
        200,
      );

      const notesBin = join(STUDIO, "notes.mjs");
      const listRun = spawnSync("bun", [notesBin], { cwd: dir, encoding: "utf8" });
      assert.equal(listRun.status, 0, listRun.stderr);
      assert.match(listRun.stdout, /compare v1_sbs\.mp4/);
      assert.match(listRun.stdout, /tap OURS · right/);

      const detailRun = spawnSync("bun", [notesBin, "cmpnote1", "--no-lessons"], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(detailRun.status, 0, detailRun.stderr);
      assert.match(
        detailRun.stdout,
        /seen in compare video: renders\/reference\/v1_sbs\.mp4 \(REF \| OURS side-by-side, start 10s\)/,
      );
    } finally {
      film.stop();
    }
  }, 60000);

  test("emits compare-videos SSE for renders and lazily created references while ignoring skipped internal render folders", async () => {
    const { dir, film, events, waitCompareCount } = makeApiFixture({
      withRefs: false,
      withSound: false,
    });
    const countCmp = () => events.filter((ev) => ev === "compare-videos").length;
    film.start();
    try {
      mkdirSync(join(dir, "renders/live"), { recursive: true });
      writeFileSync(join(dir, "renders/live/video_small.mp4"), "internal");
      writeFileSync(join(dir, "renders/reference/v9_sbs.mp4"), "new compare video");
      await waitCompareCount(1);
      assert.equal(countCmp(), 1);

      const beforeRefCount = countCmp();
      mkdirSync(join(dir, "references"), { recursive: true });
      writeFileSync(join(dir, "references/ref.mp4"), "new reference");
      await waitCompareCount(beforeRefCount + 1);
      assert.ok(countCmp() > beforeRefCount);

      const chunk = "renders/chunks/c0.mp4";
      mkdirSync(join(dir, "renders/chunks"), { recursive: true });
      writeFileSync(join(dir, chunk), "first chunk");
      const compare = "renders/reference/ref_vs_c0.mp4";
      writeFileSync(join(dir, compare), "comparison with tracked chunk");
      writeRenderEvidence(join(dir, compare), {
        compareLayout: "hstack",
        compareOurs: { path: chunk, ...renderIdentity(join(dir, chunk)) },
      });
      await waitCompareCount(countCmp() + 1);
      const beforeChunkCount = countCmp();
      writeFileSync(join(dir, chunk), "replacement chunk with different bytes");
      await waitCompareCount(beforeChunkCount + 1);
      assert.match(
        listCompareVideos(dir).videos.find((v) => v.path === compare).staleReason,
        /chunks\/c0\.mp4/,
      );
    } finally {
      film.stop();
    }
  }, 15000);
});
