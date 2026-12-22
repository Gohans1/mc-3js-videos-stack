import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { keyframeSpan, patchDraft, readVideoStream } from "../src/patch-draft.mjs";

const run = (cmd, args, encoding = "utf8") => {
  const r = spawnSync(cmd, args, { encoding, timeout: 60_000 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};

const clip = (file, color, seconds, { size = "128x72", timescale = 15360 } = {}) =>
  run("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=${size}:r=30:d=${seconds}`,
    "-c:v", "libx264", "-g", "30", "-keyint_min", "30", "-sc_threshold", "0", "-bf", "0",
    "-pix_fmt", "yuv420p", "-video_track_timescale", String(timescale), file,
  ]);

const times = (file) =>
  run("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time",
    "-of", "csv=p=0", file,
  ]).trim();

const redness = (file, frame) => {
  const [r, , b] = run(
    "ffmpeg",
    [
      "-v", "error", "-i", file, "-vf", `select=eq(n\\,${frame}),scale=1:1`, "-frames:v", "1",
      "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ],
    "buffer",
  );
  return r > b ? "red" : "blue";
};

const workspace = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "patch-draft-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a redrawn stretch replaces exactly its frames and every frame keeps its time", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  const span = join(dir, "span.mp4");
  clip(draft, "blue", 4);
  const before = times(draft);

  const wanted = keyframeSpan(readVideoStream(draft), 40, 50);
  assert.deepEqual(wanted, { first: 30, last: 59 });
  clip(span, "red", 1, { timescale: 30 });
  patchDraft(draft, span, wanted.first);

  assert.equal(times(draft), before);
  assert.deepEqual(
    [29, 30, 59, 60].map((frame) => redness(draft, frame)),
    ["blue", "red", "red", "blue"],
  );
  assert.deepEqual(readdirSync(dir).toSorted(), ["draft_video.mp4", "span.mp4"]);
});

test("a stretch reaching the film's end or start patches without an empty part", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  const span = join(dir, "span.mp4");
  clip(draft, "blue", 3);
  const before = times(draft);
  clip(span, "red", 1);

  patchDraft(draft, span, 0);
  patchDraft(draft, span, 60);

  assert.equal(times(draft), before);
  assert.deepEqual(
    [0, 29, 30, 59, 60, 89].map((frame) => redness(draft, frame)),
    ["red", "red", "blue", "blue", "red", "red"],
  );
});

test("a stretch encoded unlike the draft is refused and the draft stays as it was", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  const span = join(dir, "span.mp4");
  clip(draft, "blue", 3);
  clip(span, "red", 1, { size: "64x36" });
  const before = readFileSync(draft);

  assert.throws(() => patchDraft(draft, span, 30), /encoded differently/);
  assert.deepEqual(readFileSync(draft), before);
});
