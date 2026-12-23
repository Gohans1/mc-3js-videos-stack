import { appendFileSync, existsSync, readFileSync } from "node:fs";

export const MAX_ATTEMPTS = 2;

export const planUnits = ({ films, cases, n, blocking = false }) => {
  const jobs = films.flatMap((film) => cases.map((step) => ({ film, step })));
  if (blocking) jobs.push({ film: "blocking", step: "blocking" });
  const units = [];
  for (let rep = 0; rep < n; rep++)
    for (const job of jobs) for (const side of rep % 2 ? ["b", "a"] : ["a", "b"]) units.push({ ...job, side, rep });
  return units;
};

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

const inUnit = (row, unit) =>
  row.film === unit.film && row.step === unit.step && row.side === unit.side && row.rep === unit.rep;

export const pendingUnits = (units, rows) =>
  units.filter((unit) => {
    const mine = rows.filter((row) => inUnit(row, unit));
    return !mine.some((row) => row.ok) && mine.length < MAX_ATTEMPTS;
  });

export const samplesOf = (rows, { film, step, side }) => {
  const byRep = new Map();
  for (const row of rows)
    if (row.ok && row.film === film && row.step === step && row.side === side) byRep.set(row.rep, row);
  return [...byRep.values()].toSorted((x, y) => x.rep - y.rep);
};
