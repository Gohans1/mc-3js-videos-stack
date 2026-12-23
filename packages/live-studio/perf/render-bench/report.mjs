import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareTimes, judgeCase, median, medianCi, weeklyHours } from "../stats.mjs";
import { STEPS, WEEKLY, weightsFor } from "./cases.mjs";
import { comparePictures, judgePicture } from "./picture.mjs";
import { readRows, samplesOf } from "./plan.mjs";

const SIDES = ["a", "b"];
const RANK = { same: 0, unchecked: 1, changed: 2 };

const comparer = (runDir) => {
  const file = join(runDir, "picture.json");
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return async (one, two) => {
    const key = `${one.path}@${one.at}|${two.path}@${two.at}`;
    saved[key] ??= await comparePictures(join(runDir, one.path), join(runDir, two.path));
    writeFileSync(file, JSON.stringify(saved));
    return saved[key];
  };
};

const outputsOf = (rows, name, dirOf) =>
  rows.flatMap((row) => (row.files.includes(name) ? [{ path: `${dirOf(row)}/${name}`, at: row.at }] : []));

const pictureOf = async (compare, a, b, dirOf) => {
  if (!a.length || !b.length) return { state: "unchecked", outside: [] };
  const names = [...new Set([...a, ...b].flatMap((row) => row.files))];
  let worst = { state: "same", outside: [], noise: { max: 0, count: 0 } };
  for (const name of names) {
    const references = outputsOf(a, name, dirOf),
      candidates = outputsOf(b, name, dirOf);
    if (!references.length || candidates.length !== b.length) return { state: "changed", outside: [name] };
    const noise = [];
    for (let i = 0; i < references.length; i++)
      for (let j = i + 1; j < references.length; j++) noise.push(await compare(references[i], references[j]));
    const diffs = [];
    for (const candidate of candidates) {
      const mine = [];
      for (const reference of references) mine.push(await compare(reference, candidate));
      diffs.push(mine);
    }
    const judged = judgePicture({ noise, candidates: diffs });
    const outside = judged.outside.map((i) => candidates[i].path);
    if (RANK[judged.state] > RANK[worst.state]) worst = { ...judged, outside };
    else worst.outside.push(...outside);
    worst.noise = {
      max: Math.max(worst.noise?.max ?? 0, judged.noise.max),
      count: Math.max(worst.noise?.count ?? 0, judged.noise.count),
    };
  }
  return worst;
};

const byRep = (rows, pick) => {
  const list = [];
  for (const row of rows) list[row.rep] = pick(row);
  return list;
};
const aligned = (a, b, pick) => {
  const one = byRep(a, pick),
    two = byRep(b, pick);
  const length = Math.max(one.length, two.length);
  return [
    Array.from({ length }, (_, i) => one[i] ?? null),
    Array.from({ length }, (_, i) => two[i] ?? null),
  ];
};

const spread = (values) => {
  const real = values.filter(Number.isFinite);
  if (!real.length) return null;
  const [lo, hi] = medianCi(real);
  return { n: real.length, median: median(real), min: Math.min(...real), max: Math.max(...real), lo, hi };
};

const RESOURCES = {
  returnS: (row) => (row.exitMs - row.waitMs) / 1000,
  waitS: (row) => row.waitMs / 1000,
  heldS: (row) => row.heldMs / 1000,
  cpuS: (row) => row.cpuS,
  peakMb: (row) => row.peakMb,
  vramRiseMb: (row) => row.vramRiseMb,
  readMb: (row) => row.readMb,
  otherCpuPct: (row) => row.load.during.otherCpu,
  freeRamMb: (row) => row.load.during.freeRamMb,
  otherChromes: (row) => row.load.during.otherChromes,
  defenderCores: (row) => row.load.during.defenderCores,
};

const resourcesOf = (rows) =>
  Object.fromEntries(
    Object.entries(RESOURCES).map(([key, pick]) => {
      const values = rows.map(pick).filter((v) => typeof v === "number");
      return [key, values.length ? median(values) : null];
    }),
  );

const phasesMedian = (rows) => {
  const seen = rows.map((row) => row.phases).filter(Boolean);
  if (!seen.length) return null;
  const names = [...new Set(seen.flatMap(Object.keys))];
  return Object.fromEntries(
    names.map((name) => [name, median(seen.map((phases) => phases[name] ?? 0))]).toSorted((x, y) => y[1] - x[1]),
  );
};

const splitPairs = (a, b) => b.filter((row, i) => row.split || a[i].split).length;

const lineDiff = (one, two) => {
  const [a, b] = [one, two].map((file) => readFileSync(file, "utf8").split("\n"));
  const only = (list, other, sign) =>
    list
      .filter((line) => !other.includes(line))
      .slice(0, 6)
      .map((line) => `    ${sign} ${line}`);
  return [...only(a, b, "-"), ...only(b, a, "+")];
};

const caseOf = async (compare, runDir, rows, film, step) => {
  const [a, b] = SIDES.map((side) => samplesOf(rows, { film, step, side }));
  if (!a.length && !b.length) return null;
  const [before, after] = aligned(a, b, (row) => row.ownMs / 1000);
  const picture = await pictureOf(compare, a, b, (row) => `out/${film}/${step}/${row.side}-${row.rep}`);
  const judged = judgeCase(...aligned(a, b, (row) => row), picture.state);
  const measure = (name, key, scale) => ({
    ...judged[name],
    before: spread(a.map((row) => row[key] / scale)),
    after: spread(b.map((row) => row[key] / scale)),
  });
  const changedText = picture.outside[0]?.endsWith(".txt");
  return {
    id: `${film}/${step}`,
    a: before,
    b: after,
    before: spread(before),
    after: spread(after),
    ...judged.wall,
    cpu: measure("cpu", "cpuS", 1),
    lock: measure("lock", "heldMs", 1000),
    split: splitPairs(a, b),
    lines: changedText
      ? lineDiff(join(runDir, `out/${film}/${step}/a-${a[0].rep}/check.txt`), join(runDir, picture.outside[0]))
      : [],
    picture: picture.state,
    noise: picture.noise,
    outside: picture.outside,
    failed: rows.filter((r) => !r.ok && r.film === film && r.step === step).length,
    resources: { a: resourcesOf(a), b: resourcesOf(b) },
    phases: { a: phasesMedian(a), b: phasesMedian(b) },
  };
};

const blockingOf = async (compare, rows) => {
  const [a, b] = SIDES.map((side) => samplesOf(rows, { film: "blocking", step: "blocking", side }));
  if (!a.length && !b.length) return null;
  const line = (key, scale, words) => {
    const [before, after] = aligned(a, b, (row) => row[key] / scale);
    return { before: spread(before), after: spread(after), ...compareTimes(before, after, words) };
  };
  const films = [...new Set([...a, ...b].flatMap((row) => row.sessions.map((s) => s.film)))];
  const sessions = [];
  for (const film of films) {
    const of = (side) => side.map((row) => ({ ...row, ...row.sessions.find((s) => s.film === film) }));
    const picture = await pictureOf(compare, of(a), of(b), (row) => `out/blocking/${film}/${row.side}-${row.rep}`);
    const waits = (side) => (side.length ? median(of(side).map((s) => s.waitMs / 1000)) : null);
    const took = (side) => (side.length ? median(of(side).map((s) => s.fileMs / 1000)) : null);
    sessions.push({
      film,
      waitS: { a: waits(a), b: waits(b) },
      fileS: { a: took(a), b: took(b) },
      picture: picture.state,
    });
  }
  const changed = sessions.some((s) => s.picture !== "same");
  const hold = (result, better = "faster") =>
    changed && result.verdict === better ? { ...result, verdict: "not shown" } : result;
  return {
    first: hold(line("firstMs", 1000)),
    last: hold(line("lastMs", 1000)),
    cpu: hold(line("cpuS", 1, ["less CPU", "more CPU"]), "less CPU"),
    lock: hold(line("heldMs", 1000, ["less lock time", "more lock time"]), "less lock time"),
    split: splitPairs(a, b),
    sessions,
  };
};

export const report = async ({ runDir, config }) => {
  const rows = readRows(join(runDir, "runs.jsonl"));
  const compare = comparer(runDir);
  const cases = [];
  for (const film of config.films)
    for (const step of Object.keys(STEPS).filter((id) => config.cases.includes(id))) {
      const found = await caseOf(compare, runDir, rows, film, step);
      if (found) cases.push(found);
    }
  const score = weeklyHours(cases, weightsFor(config.films));
  const blocking = await blockingOf(compare, rows);
  return { config, cases, score, blocking };
};

const secs = (v) => (v === null || v === undefined ? "-" : v >= 100 ? v.toFixed(0) : v.toFixed(1));
const times = (s) => (s ? `${secs(s.median)} [${secs(s.min)}-${secs(s.max)}]` : "-");
const ratio = (r) => {
  if (r.ratio === null) return "-";
  return r.n === 1 ? r.ratio.toFixed(2) : `${r.ratio.toFixed(2)} [${r.lo.toFixed(2)}-${r.hi.toFixed(2)}]`;
};
const word = (c) => (c.picture === "changed" ? `CHANGED PICTURE, ${c.verdict}` : c.picture === "unchecked" ? `${c.verdict} (picture unchecked)` : c.verdict);

const pairs = (n, split) => (split ? `${n} (${split} split)` : n);

const table = (rows) => {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
  return rows.map((row) => row.map((cell, i) => String(cell).padEnd(widths[i])).join("  ").trimEnd()).join("\n");
};

export const reportText = ({ config, cases, score, blocking }, quickNote) => {
  const [a, b] = SIDES.map((side) => config.sides[side].sha.slice(0, 9));
  const out = [`render bench: a ${a} against b ${b}, ${config.n} pairs asked, ratio is b/a with its 95% interval`];
  if (quickNote) out.push(quickNote);
  const single = cases.length > 0;
  if (single) out.push(
    "",
    table([
      ["case", "pairs", "a s [min-max]", "b s [min-max]", "b/a", "word"],
      ...cases.map((c) => [c.id, pairs(c.n, c.split), times(c.before), times(c.after), ratio(c), word(c) + (c.failed ? `, ${c.failed} failed runs` : "")]),
    ]),
    "",
    "CPU seconds of the whole process tree (without what it used while queued) and seconds the GPU lock was held",
    table([
      ["case", "cpu a", "cpu b", "b/a", "word", "lock a", "lock b", "b/a", "word"],
      ...cases.map((c) => [
        c.id,
        ...[c.cpu, c.lock].flatMap((m) => [secs(m.before?.median), secs(m.after?.median), ratio(m), m.verdict]),
      ]),
    ]),
  );
  if (cases.some((c) => c.split) || blocking?.split)
    out.push("split: that many pairs did not fit one turn, so their two sides ran in separate turns, not back to back");
  if (blocking) {
    out.push("", "four sessions ask for a still of four films at once (s from the common start)");
    out.push(
      table([
        ["until", "pairs", "a s [min-max]", "b s [min-max]", "b/a", "word"],
        ...["first", "last", "cpu", "lock"].map((k) => [
          { first: "first file", last: "last file", cpu: "CPU s, all four", lock: "lock s, all four" }[k],
          pairs(blocking[k].n, blocking.split),
          times(blocking[k].before),
          times(blocking[k].after),
          ratio(blocking[k]),
          blocking[k].verdict,
        ]),
      ]),
    );
    out.push(
      table([
        ["session", "wait a", "wait b", "file a", "file b", "picture"],
        ...blocking.sessions.map((s) => [s.film, secs(s.waitS.a), secs(s.waitS.b), secs(s.fileS.a), secs(s.fileS.b), s.picture]),
      ]),
    );
  }
  out.push(
    "",
    score.counted.length
      ? `score, hours a week of single renders: a ${score.a}, b ${score.b}, b/a ${ratio(score)} ${score.verdict}`
      : "score, hours a week of single renders: no pair of single renders yet",
    `  over ${score.counted.length} weighted cases${score.missing.length ? `; no data yet, left out of both: ${score.missing.join(", ")}` : ""}`,
    `  weights: ${WEEKLY.source}`,
  );
  if (single) out.push(
    "",
    "what a run cost (medians; the times above end at the file, returns is when the command ends; neither counts the queue; other = not this run)",
    table([
      ["case", "side", "returns s", "wait s", "lock s", "cpu s", "peak MB", "vram+ MB", "read MB", "other cpu %", "free MB", "other chromes", "defender cores"],
      ...cases.flatMap((c) =>
        SIDES.map((side) => {
          const r = c.resources[side];
          return [c.id, side, ...[r.returnS, r.waitS, r.heldS, r.cpuS, r.peakMb, r.vramRiseMb, r.readMb, r.otherCpuPct, r.freeRamMb, r.otherChromes, r.defenderCores].map((v) => (v === null ? "-" : Math.round(v * 10) / 10))];
        }),
      ),
    ]),
    "",
    "biggest blocks of time inside the render, from its own time: line (old commits print none)",
    ...cases.flatMap((c) =>
      SIDES.filter((side) => c.phases[side]).map(
        (side) => `  ${c.id} ${side}: ${Object.entries(c.phases[side]).slice(0, 4).map(([k, v]) => `${k} ${secs(v)}`).join(", ")}`,
      ),
    ),
  );
  const changed = cases.filter((c) => c.outside?.length);
  if (changed.length)
    out.push(
      "",
      "look at these before believing the case:",
      ...changed.flatMap((c) => [`  ${c.id}: ${c.outside.slice(0, 3).join(", ")}`, ...c.lines]),
    );
  return out.join("\n");
};

const round = (v) => (typeof v === "number" ? +v.toFixed(3) : v);
const point = (s) => (s ? { n: s.n, median: round(s.median), lo: round(s.lo), hi: round(s.hi) } : null);

const measured = (m) => ({
  median: round(m.after?.median ?? null),
  base: round(m.before?.median ?? null),
  ratio: [m.ratio, m.lo, m.hi].map(round),
  word: m.verdict,
});

export const scoreRow = ({ config, cases, score, blocking }) => ({
  sha: config.sides.b.sha,
  vs: config.sides.a.sha,
  date: new Date().toISOString().slice(0, 10),
  n: config.n,
  load: {
    otherCpuPct: round(median(cases.map((c) => c.resources.b.otherCpuPct).filter((v) => v !== null))),
    freeRamMb: round(median(cases.map((c) => c.resources.b.freeRamMb).filter((v) => v !== null))),
  },
  cases: Object.fromEntries(
    cases.map((c) => [
      c.id,
      {
        ...point(c.after),
        base: round(c.before?.median ?? null),
        ratio: [c.ratio, c.lo, c.hi].map(round),
        word: c.verdict,
        picture: c.picture,
        split: c.split,
        cpu: measured(c.cpu),
        lock: measured(c.lock),
      },
    ]),
  ),
  score: { hoursPerWeek: score.b, base: score.a, ratio: [score.ratio, score.lo, score.hi].map(round), word: score.verdict, cases: score.counted.length },
  blocking: blocking && {
    first: point(blocking.first.after),
    last: point(blocking.last.after),
    cpu: measured(blocking.cpu),
    lock: measured(blocking.lock),
    split: blocking.split,
    base: [round(blocking.first.before?.median ?? null), round(blocking.last.before?.median ?? null)],
  },
});
