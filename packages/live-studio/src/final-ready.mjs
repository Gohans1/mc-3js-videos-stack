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

export const flagsFor = (to, usual, passed) =>
  ["res", "samples"]
    .filter((key) => passed[key] !== undefined || to[key] !== usual[key])
    .map((key) => ` --${key} ${to[key]}`)
    .join("");
