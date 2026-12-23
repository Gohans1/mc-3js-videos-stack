import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { renameWithRetrySync } from "./safe-fs.mjs";

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 ** 2,
    timeout: 10 * 60_000,
  });
  if (r.error || r.status !== 0) {
    throw new Error(`${cmd} failed: ${r.error?.message ?? r.stderr.trim()}`);
  }
  return r.stdout;
};

const readVideoStream = (file) => {
  const { streams, packets } = JSON.parse(
    run("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-show_data_hash", "sha256", "-show_entries",
      "stream=codec_name,width,height,has_b_frames,extradata_hash,time_base:packet=flags",
      "-of", "json", file,
    ]),
  );
  const [s] = streams;
  if (s.has_b_frames) {
    throw new Error(
      `${file} has B-frames: its packets cannot be cut by frame number, so bun run render clip draws the draft again`,
    );
  }
  return {
    frames: packets.length,
    keys: packets.flatMap((p, i) => (p.flags.includes("K") ? [i] : [])),
    encoding: [s.codec_name, s.width, s.height, s.extradata_hash].join(" "),
    timescale: s.time_base.split("/")[1],
  };
};

export const countFrames = (file) =>
  Number(
    run("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-count_packets",
      "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file,
    ]),
  );

export const frameSize = (file) =>
  run("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file,
  ])
    .trim()
    .split(",")
    .map(Number);

export const hasBFrames = (file) =>
  Number(
    run("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=has_b_frames", "-of", "csv=p=0",
      file,
    ]),
  ) > 0;

export const chunkPieces = (items, per) => {
  let at = 0;
  return items.map(({ frames: [first, end], stamp, ...held }, i) => {
    const own = first === i * per && (i === items.length - 1 || end - first === per);
    const piece = { ...held, from: at, to: at + end - first, stamp: own && at === first ? stamp : null };
    if (!own) piece.misplaced = true;
    at = piece.to;
    return piece;
  });
};

export const splicedCuts = (before, drawn, from, to) =>
  before && drawn
    ? [
        ...before.filter((c) => c < from || c >= to),
        ...drawn.filter((c) => c >= from && c < to),
      ].toSorted((a, b) => a - b)
    : null;

export const widenToDraft = (draft, { first, last }, filmFrames) => {
  const name = `renders/${basename(draft)}`;
  if (!existsSync(draft)) throw new Error(`no ${name} to patch: bun run render clip`);
  const { keys, frames } = readVideoStream(draft);
  if (frames !== filmFrames) {
    throw new Error(
      `${name} has ${frames} frames and the film now has ${filmFrames}, so everything after the change moved: bun run render clip`,
    );
  }
  return {
    first: keys.findLast((k) => k <= first),
    last: (keys.find((k) => k > last) ?? frames) - 1,
  };
};

export const addPiece = (pieces = [], next) => [
  ...pieces
    .flatMap((p) => [
      { ...p, to: Math.min(p.to, next.from) },
      { ...p, from: Math.max(p.from, next.to) },
    ])
    .filter((p) => p.from < p.to),
  next,
];

export const draftRecord = (chunks, pieces, isOld) => {
  const old = chunks.flatMap(([first, last], i) => {
    const inside = pieces.filter((p) => p.from <= last && p.to > first);
    const covered = inside.reduce(
      (n, p) => n + Math.min(p.to, last + 1) - Math.max(p.from, first),
      0,
    );
    return covered < last + 1 - first || inside.some(isOld) ? [i] : [];
  });
  return {
    pieces,
    oldChunks: old.length ? old : undefined,
    samples: old.length ? undefined : Math.min(...pieces.map((p) => p.samples)),
  };
};

export const patchDraft = (draft, span, first) => {
  const whole = readVideoStream(draft);
  const patch = readVideoStream(span);
  if (patch.encoding !== whole.encoding) {
    throw new Error(
      `the draft and the redrawn stretch are encoded differently (${whole.encoding} / ${patch.encoding})`,
    );
  }
  const end = first + patch.frames;
  if (!whole.keys.includes(first) || (end !== whole.frames && !whole.keys.includes(end))) {
    throw new Error(`frames ${first}-${end - 1} do not start and end on the draft's keyframes`);
  }
  const tmp = mkdtempSync(join(dirname(resolve(draft)), `.patch-${process.pid}-`));
  try {
    const sameClock = ["-video_track_timescale", whole.timescale];
    const stretch = join(tmp, "stretch.mp4");
    run("ffmpeg", ["-v", "error", "-i", span, "-map", "0:v", "-c", "copy", ...sameClock, stretch]);
    const cuts = [first, end].filter((n) => n > 0 && n < whole.frames);
    if (cuts.length) {
      run("ffmpeg", [
        "-v", "error", "-i", draft, "-map", "0:v", "-c", "copy", "-f", "segment",
        "-segment_frames", cuts.join(","), "-reset_timestamps", "1",
        "-segment_format_options", `video_track_timescale=${whole.timescale}`,
        join(tmp, "part%d.mp4"),
      ]);
    }
    const parts = [
      ...(first > 0 ? [join(tmp, "part0.mp4")] : []),
      stretch,
      ...(end < whole.frames ? [join(tmp, `part${cuts.length}.mp4`)] : []),
    ];
    const list = join(tmp, "list.txt");
    writeFileSync(
      list,
      parts.map((f) => `file '${f.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`).join("\n"),
    );
    const out = join(tmp, "out.mp4");
    run("ffmpeg", [
      "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy",
      ...sameClock, "-use_editlist", "0", "-movflags", "+faststart", out,
    ]);
    const made = readVideoStream(out).frames;
    if (made !== whole.frames) {
      throw new Error(`the patched draft would have ${made} frames, not ${whole.frames}`);
    }
    renameWithRetrySync(out, draft);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};
