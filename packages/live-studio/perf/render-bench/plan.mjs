import { appendFileSync, existsSync, readFileSync } from "node:fs";

export const MAX_ATTEMPTS = 2;

export const planUnits = ({ films, sequences, n, blocking = false }) => {
  const jobs = films.flatMap((film) => sequences.map((sequence) => ({ film, sequence })));
  if (blocking) jobs.push({ film: "blocking", sequence: "blocking" });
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
  row.film === unit.film && row.sequence === unit.sequence && row.side === unit.side && row.rep === unit.rep;

export const pendingUnits = (units, rows, stepsOf) =>
  units.filter((unit) => {
    const mine = rows.filter((row) => inUnit(row, unit));
    if (mine.filter((row) => !row.ok).length >= MAX_ATTEMPTS) return false;
    return !stepsOf[unit.sequence].every((step) => mine.some((row) => row.ok && row.step === step));
  });

export const samplesOf = (rows, { film, step, side }) => {
  const byRep = new Map();
  for (const row of rows)
    if (row.ok && row.film === film && row.step === step && row.side === side) byRep.set(row.rep, row);
  return [...byRep.values()].toSorted((x, y) => x.rep - y.rep);
};
