import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { addPiece, chunkPieces, draftRecord, patchDraft, splicedCuts, widenToDraft } from "../src/patch-draft.mjs";

const run = (cmd, args, encoding = "utf8") => {
  const r = spawnSync(cmd, args, { encoding, timeout: 60_000 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
};

const clip = (file, color, seconds, { size = "128x72", timescale = 15360, bframes = 0 } = {}) =>
  run("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=${size}:r=30:d=${seconds}`,
    "-c:v", "libx264", "-g", "30", "-keyint_min", "30", "-sc_threshold", "0", "-bf", String(bframes),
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
  clip(draft, "blue", 4, { timescale: 90000 });
  const before = times(draft);

  const wanted = widenToDraft(draft, { first: 40, last: 50 }, 120);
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

test("a stretch that does not start and end on keyframes is refused", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  const span = join(dir, "span.mp4");
  clip(draft, "blue", 3);
  clip(span, "red", 1);
  const before = readFileSync(draft);

  assert.throws(() => patchDraft(draft, span, 10), /keyframes/);
  assert.deepEqual(readFileSync(draft), before);
});

test("a draft with B-frames is refused: its packets cannot be cut by frame number", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  const span = join(dir, "span.mp4");
  clip(draft, "blue", 3, { bframes: 2 });
  clip(span, "red", 1, { bframes: 2 });
  const before = readFileSync(draft);

  assert.throws(() => patchDraft(draft, span, 30), /B-frames.*bun run render clip/);
  assert.deepEqual(readFileSync(draft), before);
});

test("a draft of another length than the film is not patched", (t) => {
  const dir = workspace(t);
  const draft = join(dir, "draft_video.mp4");
  clip(draft, "blue", 3);

  assert.throws(
    () => widenToDraft(draft, { first: 30, last: 40 }, 120),
    /has 90 frames and the film now has 120/,
  );
});

test("a draft is older wherever one of its pieces is older or no piece covers it", () => {
  const chunks = [
    [0, 899],
    [900, 1799],
  ];
  const piece = (from, to, stamp, samples = 8) => ({ from, to, stamp, samples });
  let pieces;
  const patch = (next, film) => {
    pieces = addPiece(pieces, next);
    return draftRecord(chunks, pieces, (p) => p.stamp !== film);
  };

  assert.deepEqual(patch(piece(0, 210, "b"), "b").oldChunks, [0, 1]);
  assert.deepEqual(patch(piece(900, 1800, "a"), "a").oldChunks, [0]);
  assert.deepEqual(patch(piece(210, 900, "a"), "a").oldChunks, [0]);
  const whole = patch(piece(0, 240, "a", 1), "a");
  assert.equal(whole.oldChunks, undefined);
  assert.equal(whole.samples, 1);
});

test("a joined chunk is old when its file holds another stretch than its place in the draft", () => {
  const item = (from, to) => ({ frames: [from, to], stamp: "a" });
  const misplaced = (per, ...items) =>
    chunkPieces(items, per).flatMap((p, i) => (p.stamp === "a" ? [] : [i]));

  assert.deepEqual(misplaced(150, item(0, 150), item(150, 300), item(300, 330)), []);
  assert.deepEqual(misplaced(300, item(0, 300), item(150, 300)), [1]);
  assert.deepEqual(misplaced(150, item(0, 300), item(150, 300), item(300, 450)), [0, 1, 2]);
});

test("a patch over an old draft takes the new cuts inside its stretch and keeps the draft's outside", () => {
  assert.deepEqual(splicedCuts([0, 2, 9, 14], [0, 3, 8, 11], 5, 12), [0, 2, 8, 11, 14]);
  assert.equal(splicedCuts(undefined, [0, 3], 0, 5), null);
});
