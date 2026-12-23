import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { hasBFrames } from "./patch-draft.mjs";
import { renameWithRetrySync } from "./safe-fs.mjs";

export const spanCover = (spans, fps, total = 0) => {
  const seconds = (f) => +(f / fps).toFixed(2);
  const newestFirst = spans
    .map((s) => ({ ...s, from: Math.round(s.start * fps), to: Math.round(s.end * fps) }))
    .toSorted((a, b) => b.made - a.made);
  const past = newestFirst.filter((s) => total && s.to > total);
  const inTime = newestFirst.filter((s) => !past.includes(s));
  const drawsAll = (list, { from, to }) => {
    let at = from;
    for (const other of list.toSorted((a, b) => a.from - b.from))
      if (other.from <= at) at = Math.max(at, other.to);
    return at >= to;
  };
  const current = inTime.filter((s, i) => !drawsAll(inTime.slice(0, i), s));
  const used = current
    .filter((s) => !current.some((o) => o.from <= s.from && s.to < o.to))
    .toSorted((a, b) => a.from - b.from)
    .map((s, i, list) => {
      const frames = Math.min(s.to, list[i + 1]?.from ?? s.to) - s.from;
      return { ...s, frames, cut: frames < s.to - s.from };
    });
  const leftOut = [
    ...past.map((s) => ({ ...s, why: "past" })),
    ...inTime.filter((s) => !current.includes(s)).map((s) => ({ ...s, why: "replaced" })),
    ...current
      .filter((s) => !used.some((u) => u.name === s.name))
      .map((s) => ({ ...s, why: "inside", host: used.find((u) => u.from <= s.from && s.to < u.to) })),
  ];
  const missing = [];
  let at = 0;
  for (const { from, to } of [...used, { from: total, to: 0 }]) {
    if (from > at) missing.push([seconds(at), seconds(from)]);
    at = to;
  }
  return { used, leftOut, missing };
};

const ffmpeg = (args, failure) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], {
    stdio: "inherit",
    windowsHide: true,
  });
  if (r.status === 0) return;
  const cause = r.error?.message ?? r.signal;
  throw new Error(`${failure}${cause ? ` (${cause})` : ""}`);
};

export const concatSpans = (parts, out) => {
  const work = mkdtempSync(join(tmpdir(), "render-join-spans-"));
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.${Date.now()}.tmp.mp4`);
  try {
    const normalized = parts.map((part, i) => {
      if (part.cut && hasBFrames(part.path))
        throw new Error(
          `${part.name} has B-frames, so its tail cannot be cut on a frame: draw it again (--span ${part.start},${part.end})`,
        );
      const norm = join(work, `s${String(i).padStart(3, "0")}.mp4`);
      ffmpeg(
        [
          "-fflags", "+genpts", "-i", part.path, "-c", "copy",
          ...(part.cut ? ["-frames:v", String(part.frames)] : []),
          "-video_track_timescale", "90000", "-use_editlist", "0", norm,
        ],
        `failed to normalize ${part.name}`,
      );
      return norm;
    });
    const list = join(work, "list.txt");
    writeFileSync(
      list,
      normalized.map((f) => `file '${f.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`).join("\n"),
    );
    ffmpeg(
      [
        "-f", "concat", "-safe", "0", "-i", list, "-c", "copy",
        "-use_editlist", "0", "-movflags", "+faststart", tmp,
      ],
      "join-spans failed",
    );
    renameWithRetrySync(tmp, out);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(tmp, { force: true });
  }
};
