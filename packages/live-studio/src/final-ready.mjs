const finest = (values, run) => {
  const finer = values.filter((v) => v > run);
  return finer.length && finer.length * 2 >= values.length ? Math.max(...finer) : run;
};

export const finalReady = (parts, run) => {
  const samples = finest(parts.map((p) => p.samples), run.samples);
  const res = finest(parts.map((p) => p.res), run.res);
  const where = (wanted) => parts.flatMap((p, i) => (wanted(p) ? [i] : []));
  const resized = where((p) => p.res !== res);
  const stale = where((p) => p.old && !p.misplaced && p.res === res);
  const resampled = where((p) => !p.old && p.res === res && p.samples !== samples);
  const redo = where((p) => p.old || p.res !== res || p.samples !== samples);
  return { samples, res, stale, resized, resampled, redo };
};

export const spanCover = (spans, fps, total = 0) => {
  const frame = (s) => Math.round(s * fps);
  const seconds = (f) => +(f / fps).toFixed(2);
  const used = [];
  const leftOut = [];
  for (const span of spans.toSorted((a, b) => b.made - a.made)) {
    const past = total && frame(span.end) > total;
    const covered = used.some(
      (other) => frame(span.start) < frame(other.end) && frame(other.start) < frame(span.end),
    );
    (past || covered ? leftOut : used).push(span);
  }
  used.sort((a, b) => a.start - b.start);
  const missing = [];
  let at = 0;
  for (const { start, end } of [...used, { start: seconds(total), end: 0 }]) {
    if (frame(start) > at) missing.push([seconds(at), start]);
    at = frame(end);
  }
  return { used, leftOut, missing };
};

export const flagsFor = (to, usual, passed) =>
  ["res", "samples"]
    .filter((key) => passed[key] !== undefined || to[key] !== usual[key])
    .map((key) => ` --${key} ${to[key]}`)
    .join("");

export const joinWarnings = ({ stale, resized = [], resampled = [], res, samples }, piece) => {
  const each = (list, read) => [...new Set(list.map(read))].join(" and ");
  const line = (list, one, many, rest) =>
    list.length && `⚠ ${piece.named(list)} ${list.length === 1 ? one : many} ${rest()}`;
  return [
    line(stale, "was", "were", () => `drawn before the film's last change${piece.since(stale)}`),
    line(resized, "was", "were", () => `drawn at ${each(resized, piece.size)}, not at this final's ${res}p`),
    line(
      resampled,
      "was",
      "were",
      () =>
        `drawn with ${each(resampled, piece.samples)} sub-frames a frame, not ${samples === piece.runSamples ? "this run's" : "the finer ones'"} ${samples}`,
    ),
  ].filter(Boolean);
};
