import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { judgeCase, median, medianInterval, MIN_PAIRS, weeklyHours } from "../stats.mjs";
import { STEPS, WEEKLY, weightsFor } from "./cases.mjs";
import { comparePictures, judgePicture } from "./picture.mjs";
import { readRows, samplesOf } from "./plan.mjs";

export const FORMAT = 2;
const SIDES = ["a", "b"];
const MEASURES = ["wall", "cpu", "lock"];
const LOSSES = new Set(["slower", "more CPU", "more lock time"]);
const RANK = { same: 0, unchecked: 1, changed: 2 };

const comparer = (runDir) => {
  const file = join(runDir, "picture.json");
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return async (one, two) => {
    const key = `${one.path}@${one.at}|${two.path}@${two.at}`;
    saved[key] ??= await comparePictures(join(runDir, one.path), join(runDir, two.path));
    writeFileSync(file, JSON.stringify(saved));
    return saved[key].tiles;
  };
};

const outputsOf = (rows, name, dirOf) =>
  rows.flatMap((row) => (row.files.includes(name) ? [{ path: `${dirOf(row)}/${name}`, at: row.at }] : []));

const pictureOf = async (compare, a, b, dirOf) => {
  let worst = { state: a.length && b.length ? "same" : "unchecked", noise: 0, outside: [] };
  if (!a.length || !b.length) return worst;
  for (const name of new Set([...a, ...b].flatMap((row) => row.files))) {
    const references = outputsOf(a, name, dirOf),
      candidates = outputsOf(b, name, dirOf);
    if (!references.length || candidates.length !== b.length) return { state: "changed", noise: 0, outside: [name] };
    const noise = [];
    for (let i = 0; i < references.length; i++)
      for (let j = i + 1; j < references.length; j++)
        noise.push({ i, j, tiles: await compare(references[i], references[j]) });
    const diffs = [];
    for (const candidate of candidates) {
      const mine = [];
      for (const reference of references) mine.push(await compare(reference, candidate));
      diffs.push(mine);
    }
    const judged = judgePicture({ refs: references.length, noise, candidates: diffs });
    worst = {
      state: RANK[judged.state] > RANK[worst.state] ? judged.state : worst.state,
      noise: Math.max(worst.noise, judged.noise.max),
      outside: [...worst.outside, ...judged.outside.map((i) => candidates[i].path)],
    };
  }
  return worst;
};

const byRep = (rows) => {
  const list = [];
  for (const row of rows) list[row.rep] = row;
  return list;
};

const aligned = (a, b) => {
  const [one, two] = [byRep(a), byRep(b)];
  const length = Math.max(one.length, two.length);
  return [one, two].map((list) => Array.from({ length }, (_, i) => list[i] ?? null));
};

const setsOf = (a, b, planned) => {
  const set = (confirming) => aligned(...[a, b].map((rows) => rows.filter((row) => row.rep >= planned === confirming)));
  const second = set(true);
  return { first: set(false), second: second[0].some(Boolean) ? second : null };
};

const spread = (values) => {
  const real = values.filter(Number.isFinite);
  if (!real.length) return null;
  const [lo, hi] = medianInterval(real) ?? [null, null];
  return { n: real.length, median: median(real), min: Math.min(...real), max: Math.max(...real), lo, hi };
};

const RESOURCES = {
  returnS: (row) => row.exitMs / 1000,
  waitS: (row) => row.waitMs / 1000,
  heldS: (row) => row.heldMs / 1000,
  cpuS: (row) => row.cpuS,
  peakMb: (row) => row.peakMb,
  vramRiseMb: (row) => row.vramRiseMb,
  readMb: (row) => row.readMb,
  leftovers: (row) => row.leftovers,
  otherCpuPct: (row) => row.load.during.otherCpu,
  freeRamMb: (row) => row.load.during.freeRamMb,
  otherChromes: (row) => row.load.during.otherChromes,
  defenderCores: (row) => row.load.during.defenderCores,
};

const resourcesOf = (rows) =>
  Object.fromEntries(
    Object.entries(RESOURCES).map(([key, pick]) => {
      const values = rows.map(pick).filter((v) => typeof v === "number");
      if (!values.length) return [key, null];
      return [key, key === "leftovers" ? values.reduce((sum, v) => sum + v, 0) : median(values)];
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

const broken = () => ({ n: 0, ratio: null, lo: null, hi: null, seen: "not shown", verdict: "BROKEN", confirm: null });

const caseOf = async (compare, runDir, rows, { film, step }, planned) => {
  const mine = rows.filter((row) => row.film === film && row.step === step);
  const bad = mine.filter((row) => !row.ok && row.side === "b");
  const [a, b] = SIDES.map((side) => samplesOf(mine, { film, step, side }));
  const sets = setsOf(a, b, planned);
  const picture = await pictureOf(compare, a, b, (row) => `out/${film}/${step}/${row.side}-${row.rep}`);
  const judged = bad.length
    ? { wall: broken(), cpu: broken(), lock: broken(), needsConfirm: false }
    : judgeCase({ ...sets, planned, picture: picture.state });
  const [before, after] = sets.first;
  const measure = (name, key, scale) => ({
    ...judged[name],
    before: spread(before.map((row) => (row ? row[key] / scale : null))),
    after: spread(after.map((row) => (row ? row[key] / scale : null))),
  });
  const changedText = picture.outside[0]?.endsWith(".txt");
  return {
    id: `${film}/${step}`,
    film,
    step,
    n: after.filter(Boolean).length,
    broken: bad.length,
    why: bad[0]?.why ?? null,
    failedA: mine.filter((row) => !row.ok && row.side === "a").length,
    wall: measure("wall", "wallMs", 1000),
    cpu: measure("cpu", "cpuS", 1),
    lock: measure("lock", "heldMs", 1000),
    needsConfirm: judged.needsConfirm,
    a: before.map((row) => (row ? row.wallMs / 1000 : null)),
    b: after.map((row) => (row ? row.wallMs / 1000 : null)),
    split: splitPairs(a, b),
    picture: picture.state,
    noise: picture.noise,
    outside: picture.outside,
    lines: changedText
      ? lineDiff(join(runDir, `out/${film}/${step}/a-${a[0].rep}/check.txt`), join(runDir, picture.outside[0]))
      : [],
    resources: { a: resourcesOf(a), b: resourcesOf(b) },
    phases: { a: phasesMedian(a), b: phasesMedian(b) },
  };
};

const blockingOf = async (compare, rows, planned) => {
  const mine = rows.filter((row) => row.step === "blocking");
  const bad = mine.filter((row) => !row.ok && row.side === "b");
  const [a, b] = SIDES.map((side) => samplesOf(mine, { film: "blocking", step: "blocking", side }));
  const films = [...new Set([...a, ...b].flatMap((row) => row.sessions.map((s) => s.film)))];
  const sessions = [];
  for (const film of films) {
    const of = (side) => side.map((row) => ({ ...row, ...row.sessions.find((s) => s.film === film) }));
    const picture = await pictureOf(compare, of(a), of(b), (row) => `out/blocking/${film}/${row.side}-${row.rep}`);
    const middle = (side, key) => (side.length ? median(of(side).map((s) => s[key] / 1000)) : null);
    sessions.push({
      film,
      waitS: { a: middle(a, "waitMs"), b: middle(b, "waitMs") },
      fileS: { a: middle(a, "fileMs"), b: middle(b, "fileMs") },
      picture: picture.state,
    });
  }
  const state = sessions.reduce((worst, s) => (RANK[s.picture] > RANK[worst] ? s.picture : worst), "same");
  const picture = sessions.length ? state : "unchecked";
  const judge = (key) => {
    const timed = (list) => list.map((row) => ({ ...row, wallMs: row[key] }));
    return judgeCase({ ...setsOf(timed(a), timed(b), planned), planned, picture });
  };
  const [first, last] = [judge("firstMs"), judge("lastMs")];
  const sets = setsOf(a, b, planned);
  const line = (judged, key, scale) => {
    const [before, after] = sets.first.map((list) => list.map((row) => (row ? row[key] / scale : null)));
    return { ...(bad.length ? broken() : judged), before: spread(before), after: spread(after) };
  };
  return {
    n: sets.first[1].filter(Boolean).length,
    broken: bad.length,
    why: bad[0]?.why ?? null,
    needsConfirm: !bad.length && (first.needsConfirm || last.needsConfirm),
    first: line(first.wall, "firstMs", 1000),
    last: line(last.wall, "lastMs", 1000),
    cpu: line(first.cpu, "cpuS", 1),
    lock: line(first.lock, "heldMs", 1000),
    split: splitPairs(a, b),
    lateStartMs: Math.max(0, ...[...a, ...b].map((row) => row.lateStartMs)),
    leftovers: mine.reduce((sum, row) => sum + (row.leftovers ?? 0), 0),
    picture,
    sessions,
  };
};

export const report = async ({ runDir, config }) => {
  if (config.format !== FORMAT)
    throw new Error(`${runDir} was saved by another version of render-bench and cannot be read: measure again under a new --run`);
  const rows = readRows(join(runDir, "runs.jsonl"));
  const compare = comparer(runDir);
  const order = Object.keys(STEPS);
  const films = [...new Set(config.planned.map((job) => job.film))];
  const cases = [];
  for (const job of config.planned.toSorted(
    (x, y) => films.indexOf(x.film) - films.indexOf(y.film) || order.indexOf(x.step) - order.indexOf(y.step),
  ))
    cases.push(await caseOf(compare, runDir, rows, job, config.n));
  const scored = cases.filter((c) => !c.broken).map((c) => ({ id: c.id, a: c.a, b: c.b, picture: c.picture }));
  const score = weeklyHours(scored, weightsFor(films));
  const blocking = config.blocking ? await blockingOf(compare, rows, config.n) : null;
  const claims = [
    ...cases.filter((c) => c.needsConfirm).map(({ film, step }) => ({ film, step })),
    ...(blocking?.needsConfirm ? [{ film: "blocking", step: "blocking" }] : []),
  ];
  return { config, cases, score, blocking, claims };
};

export const failures = ({ cases, blocking }) => {
  const found = cases.flatMap((c) => [
    ...(c.broken ? [`${c.id}: BROKEN on b`] : []),
    ...(c.picture === "changed" ? [`${c.id}: changed picture`] : []),
    ...MEASURES.filter((m) => LOSSES.has(c[m].verdict)).map((m) => `${c.id}: ${c[m].verdict}`),
  ]);
  if (!blocking) return found;
  if (blocking.broken) found.push("blocking: BROKEN on b");
  if (blocking.picture === "changed") found.push("blocking: changed picture");
  for (const key of ["first", "last", "cpu", "lock"])
    if (LOSSES.has(blocking[key].verdict)) found.push(`blocking ${key}: ${blocking[key].verdict}`);
  return found;
};

export const rowProblems = ({ config, cases, blocking }) => {
  if (config.quick) return ["a quick run is not a scoreboard row"];
  if (config.n < MIN_PAIRS) return [`the run was planned with ${config.n} pairs, a row needs ${MIN_PAIRS}`];
  return [...cases, ...(blocking ? [{ id: "blocking", ...blocking }] : [])].flatMap((c) => {
    if (c.broken) return [`${c.id}: BROKEN on b`];
    if (c.n < config.n) return [`${c.id}: ${c.n} of ${config.n} pairs`];
    return c.needsConfirm ? [`${c.id}: a gain waits for its confirming set`] : [];
  });
};

const secs = (v) => (v === null || v === undefined ? "-" : v >= 100 ? v.toFixed(0) : v.toFixed(1));
const times = (s) => (s ? `${secs(s.median)} [${secs(s.min)}-${secs(s.max)}]` : "-");
const ratio = (r) => {
  if (!r || r.ratio === null) return "-";
  return r.lo === null ? r.ratio.toFixed(2) : `${r.ratio.toFixed(2)} [${r.lo.toFixed(2)}-${r.hi.toFixed(2)}]`;
};

const noteOf = (measure, waiting) => {
  if (measure.seen === measure.verdict || measure.seen === "not shown") return measure.verdict;
  return `${measure.verdict} (seen once: ${waiting ? "needs the confirming set" : "not confirmed"})`;
};

const word = (c) => {
  if (c.broken) return `BROKEN on b: ${c.why}`;
  const failed = c.failedA ? `, ${c.failedA} failed runs on a` : "";
  if (!c.n) return `no pair yet${failed}`;
  const said = noteOf(c.wall, c.needsConfirm);
  if (c.picture === "changed") return `CHANGED PICTURE, ${said}${failed}`;
  return `${said}${c.picture === "unchecked" ? " (picture unchecked)" : ""}${failed}`;
};

const pairs = (n, split) => (split ? `${n} (${split} split)` : n);

const table = (rows) => {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
  return rows.map((row) => row.map((cell, i) => String(cell).padEnd(widths[i])).join("  ").trimEnd()).join("\n");
};

const caseTables = (cases) => {
  const again = cases.some((c) => MEASURES.some((m) => c[m].confirm));
  const second = (m) => (again ? [ratio(m.confirm)] : []);
  const head = again ? ["2nd set"] : [];
  return [
    "",
    table([
      ["case", "pairs", "a s [min-max]", "b s [min-max]", "b/a", ...head, "word"],
      ...cases.map((c) => [
        c.id,
        pairs(c.n, c.split),
        times(c.wall.before),
        times(c.wall.after),
        ratio(c.wall),
        ...second(c.wall),
        word(c),
      ]),
    ]),
    "",
    "CPU seconds of the whole process tree and seconds the GPU lock was held",
    table([
      ["case", "cpu a", "cpu b", "b/a", ...head, "word", "lock a", "lock b", "b/a", ...head, "word"],
      ...cases.map((c) => [
        c.id,
        ...[c.cpu, c.lock].flatMap((m) => [
          secs(m.before?.median),
          secs(m.after?.median),
          ratio(m),
          ...second(m),
          noteOf(m, c.needsConfirm),
        ]),
      ]),
    ]),
  ];
};

const blockingTables = (blocking) => [
  "",
  "four sessions ask for a still of four films at once (s from the common start)",
  table([
    ["until", "pairs", "a s [min-max]", "b s [min-max]", "b/a", "2nd set", "word"],
    ...[
      ["first", "first file"],
      ["last", "last file"],
      ["cpu", "CPU s, all four"],
      ["lock", "lock s, all four"],
    ].map(([key, label]) => [
      label,
      pairs(blocking.n, blocking.split),
      times(blocking[key].before),
      times(blocking[key].after),
      ratio(blocking[key]),
      ratio(blocking[key].confirm),
      blocking.broken ? `BROKEN on b: ${blocking.why}` : noteOf(blocking[key], blocking.needsConfirm),
    ]),
  ]),
  table([
    ["session", "wait a", "wait b", "file a", "file b", "picture"],
    ...blocking.sessions.map((s) => [s.film, secs(s.waitS.a), secs(s.waitS.b), secs(s.fileS.a), secs(s.fileS.b), s.picture]),
  ]),
  `latest session start after the common one: ${blocking.lateStartMs} ms; processes left behind: ${blocking.leftovers}`,
];

const RESOURCE_HEAD = ["case", "side", "returns s", "wait s", "lock s", "cpu s", "peak MB", "vram+ MB", "read MB", "left procs", "other cpu %", "free MB", "other chromes", "defender cores"];

const resourceTables = (cases) => [
  "",
  "what a run cost (medians, left procs summed; the times above end at the file, returns is when the command ends; wait is time in the run's own lock queue and is counted; other = not this run)",
  table([
    RESOURCE_HEAD,
    ...cases.flatMap((c) =>
      SIDES.map((side) => [
        c.id,
        side,
        ...Object.keys(RESOURCES)
          .map((key) => c.resources[side][key])
          .map((v) => (v === null ? "-" : Math.round(v * 10) / 10)),
      ]),
    ),
  ]),
  "",
  "biggest blocks of time inside the render, from its own time: line (old commits print none)",
  ...cases.flatMap((c) =>
    SIDES.filter((side) => c.phases[side]).map(
      (side) => `  ${c.id} ${side}: ${Object.entries(c.phases[side]).slice(0, 4).map(([k, v]) => `${k} ${secs(v)}`).join(", ")}`,
    ),
  ),
];

export const reportText = ({ config, cases, score, blocking }, quickNote) => {
  const [a, b] = SIDES.map((side) => config.sides[side].sha.slice(0, 9));
  const out = [
    `render bench: a ${a} against b ${b}, ${config.n} pairs planned, ratio is b/a with the exact 95% interval of its median (needs ${MIN_PAIRS} pairs)`,
  ];
  if (quickNote) out.push(quickNote);
  if (cases.length) out.push(...caseTables(cases));
  if (cases.some((c) => c.split) || blocking?.split)
    out.push("split: that many pairs did not fit one turn, so their two sides ran in separate turns, not back to back");
  if (cases.some((c) => c.step.startsWith("clip") || c.step.startsWith("final")))
    out.push("the sound of clips and finals is not compared, only their frames");
  if (blocking) out.push(...blockingTables(blocking));
  out.push(
    "",
    score.counted.length
      ? `score, hours a week of single renders: a ${score.a}, b ${score.b}, b/a ${ratio(score)}`
      : "score, hours a week of single renders: no pair of single renders yet",
    `  over ${score.counted.length} weighted cases${score.missing.length ? `; no data yet, left out of both: ${score.missing.join(", ")}` : ""}`,
    `  weights: ${WEEKLY.source}`,
  );
  if (cases.length) out.push(...resourceTables(cases));
  const changed = cases.filter((c) => c.outside.length);
  if (changed.length)
    out.push(
      "",
      "look at these before believing the case:",
      ...changed.flatMap((c) => [`  ${c.id}: ${c.outside.slice(0, 3).join(", ")}`, ...c.lines]),
    );
  const bad = failures({ cases, blocking });
  if (bad.length) out.push("", `failed: ${bad.join("; ")}`);
  return out.join("\n");
};

const round = (v) => (typeof v === "number" ? +v.toFixed(3) : v);
const measured = (m) => ({
  median: round(m.after?.median ?? null),
  base: round(m.before?.median ?? null),
  ratio: [m.ratio, m.lo, m.hi].map(round),
  again: m.confirm && [m.confirm.ratio, m.confirm.lo, m.confirm.hi].map(round),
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
      { ...measured(c.wall), picture: c.picture, split: c.split, cpu: measured(c.cpu), lock: measured(c.lock) },
    ]),
  ),
  score: { hoursPerWeek: score.b, base: score.a, ratio: [score.ratio, score.lo, score.hi].map(round), cases: score.counted.length },
  blocking: blocking && {
    first: measured(blocking.first),
    last: measured(blocking.last),
    cpu: measured(blocking.cpu),
    lock: measured(blocking.lock),
    split: blocking.split,
  },
});
