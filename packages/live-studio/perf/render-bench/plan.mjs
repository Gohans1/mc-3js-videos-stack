import { appendFileSync, existsSync, readFileSync } from "node:fs";

export const MAX_ATTEMPTS = 2;
export const TURN_CAP_MS = 3 * 60_000;

export const planUnits = ({ films, cases, n, blocking = false }) => {
  const jobs = films.flatMap((film) => cases.map((step) => ({ film, step })));
  if (blocking) jobs.push({ film: "blocking", step: "blocking" });
  const units = [];
  for (let rep = 0; rep < n; rep++)
    for (const job of jobs) units.push({ ...job, rep, order: rep % 2 ? ["b", "a"] : ["a", "b"] });
  return units;
};

export const turnFits = (firstMs, capMs = TURN_CAP_MS) => firstMs * 2 <= capMs;

export const appendRow = (file, row) => {
  const torn = existsSync(file) && !readFileSync(file, "utf8").match(/(^|\n)$/);
  appendFileSync(file, `${torn ? "\n" : ""}${JSON.stringify(row)}\n`);
};

export const readRows = (file) => {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line)] : [];
      } catch {
        return [];
      }
    });
};

const completePairs = (rows) => {
  const pairs = new Map();
  for (const row of rows) {
    if (!row.ok) continue;
    const key = JSON.stringify([row.film, row.step, row.rep, row.pair ?? null]);
    pairs.set(key, { ...pairs.get(key), [row.side]: row });
  }
  return [...pairs.values()].filter((pair) => pair.a && pair.b);
};

export const pendingUnits = (units, rows) =>
  units.filter((unit) => {
    const mine = rows.filter((row) => row.film === unit.film && row.step === unit.step && row.rep === unit.rep);
    if (completePairs(mine).length) return false;
    return new Set(mine.filter((row) => !row.ok).map((row) => row.pair)).size < MAX_ATTEMPTS;
  });

export const samplesOf = (rows, { film, step, side }) => {
  const byRep = new Map();
  for (const pair of completePairs(rows.filter((row) => row.film === film && row.step === step)))
    byRep.set(pair.a.rep, pair[side]);
  return [...byRep.values()].toSorted((x, y) => x.rep - y.rep);
};
