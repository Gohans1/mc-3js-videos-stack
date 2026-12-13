import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger } from "../../real-asset/ledger";
import { MEANING_MODEL, type MeaningModel, MODELS, openMeaning } from "../../real-asset/meaning";
import {
  clipEntries,
  rankShelf,
  type ShelfEntry,
  type ShelfHit,
  sunTag,
} from "../../real-asset/shelf";
import { EXTERNAL, LOCAL } from "../../vault.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HELP = `Usage: bun run eval:shelf [--set dev|holdout|all] [--model <id>] [--floors 0.2,0.3] [--cases [--show <methods>]] [--json]
Scores bun run real-asset shelf on the real shelf (${join(EXTERNAL, "real")} and the vault's Mixamo clips) against
scripts/evals/shelf/cases/<set>.tsv: id, --type (- for none), query, accept (a case-insensitive regex over
"type|name|categories|tags|sun", or NONE when nothing on the shelf fits). Methods: current (words only, what
REAL_ASSET_MEANING=off gives), meaning (the model alone) and hybrid@<floor> (what shelf ships; the default floor is
the model's). Prints hit@1, hit@5, MRR@10, precision@5 and the share of NONE cases with no word-matched row, then
every case a method ranks worse than current; --cases prints each case's top 5 (+ fits, ~ meaning-only).`;

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  console.log(HELP);
  process.exit(0);
}
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const set = flag("--set") ?? "all";
const model = (flag("--model") ?? MEANING_MODEL) as MeaningModel;
if (!(model in MODELS)) {
  console.error(`--model takes ${Object.keys(MODELS).join(", ")}`);
  process.exit(2);
}

type Case = { id: string; type?: string; query: string; accept: RegExp | null };
const readCases = (name: string): Case[] =>
  readFileSync(join(HERE, "cases", `${name}.tsv`), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      const [id, type, query, accept] = l.split("\t") as [string, string, string, string];
      return {
        id,
        type: type === "-" ? undefined : type,
        query,
        accept: accept === "NONE" ? null : new RegExp(accept, "i"),
      };
    });
const cases = (set === "all" ? ["dev", "holdout"] : [set]).flatMap(readCases);

const catalog = join(EXTERNAL, "real", "catalog.json");
const mixamo = join(LOCAL, "motion", "mixamo");
const factsFile = join(mixamo, "_tools", "facts.json");
const entries: ShelfEntry[] = [
  ...Object.values<ShelfEntry>(
    existsSync(catalog) ? JSON.parse(readFileSync(catalog, "utf8")) : {},
  ),
  ...clipEntries(
    readLedger(mixamo),
    existsSync(factsFile) ? JSON.parse(readFileSync(factsFile, "utf8")) : {},
    (f) => (statSync(join(mixamo, f), { throwIfNoEntry: false })?.size ?? 0) / 1e6,
  ),
];
const line = (e: ShelfEntry) =>
  `${e.type}|${e.name}|${e.categories.join("/")}|${e.tags.join(" ")}|${sunTag(e.sun) ?? ""}`;

const t0 = performance.now();
const meaning = await openMeaning(entries, { model });
console.error(`meaning ready in ${Math.round(performance.now() - t0)} ms (${model})`);

type Ranked = { index: number; match: ShelfHit["match"] }[];
type Method = (pool: ShelfEntry[], query: string, scores: Float32Array) => Ranked;
const floors = (flag("--floors") ?? String(MODELS[model].floor)).split(",").map(Number);
const METHODS: Record<string, Method> = {
  current: (pool, q) => rankShelf(pool, q),
  meaning: (_pool, _q, s) =>
    [...s.keys()].sort((a, b) => s[b]! - s[a]!).map((index) => ({ index, match: "meaning" })),
  ...Object.fromEntries(
    floors.map((floor) => [
      `hybrid@${floor}`,
      (pool: ShelfEntry[], q: string, scores: Float32Array) =>
        rankShelf(pool, q, { scores, floor }),
    ]),
  ),
};

type Result = {
  id: string;
  rank: number;
  p5: number;
  worded: boolean;
  top: string[];
  cos: string;
};
const results: Record<string, Result[]> = Object.fromEntries(
  Object.keys(METHODS).map((m) => [m, []]),
);
for (const c of cases) {
  const at = entries.flatMap((e, i) => (!c.type || e.type === c.type ? [i] : []));
  const pool = at.map((i) => entries[i]!);
  const all = await meaning.scores(c.query);
  const scores = Float32Array.from(at, (i) => all[i]!);
  const ok = (e: ShelfEntry) => Boolean(c.accept?.test(line(e)));
  for (const [name, method] of Object.entries(METHODS)) {
    const ranked = method(pool, c.query, scores);
    const shown = ranked.map((r) => pool[r.index]!);
    results[name]!.push({
      id: c.id,
      rank: c.accept ? shown.findIndex(ok) : -1,
      p5: c.accept ? shown.slice(0, 5).filter(ok).length / 5 : 0,
      worded: ranked.some((r) => r.match !== "meaning"),
      top: ranked
        .slice(0, 5)
        .map(
          (r) =>
            `${ok(pool[r.index]!) ? "+" : "-"}${r.match === "meaning" ? "~" : ""} ${pool[r.index]!.name}`,
        ),
      cos: `best ${Math.max(...scores).toFixed(3)}, best fitting ${Math.max(-1, ...pool.flatMap((e, i) => (ok(e) ? [scores[i]!] : []))).toFixed(3)}`,
    });
  }
}

const summary = Object.entries(results).map(([name, rows]) => {
  const pos = rows.filter((r) => cases.find((c) => c.id === r.id)!.accept);
  const neg = rows.filter((r) => !cases.find((c) => c.id === r.id)!.accept);
  const mean = (f: (r: Result) => number) => pos.reduce((s, r) => s + f(r), 0) / pos.length;
  return {
    method: name,
    hit1: mean((r) => Number(r.rank === 0)),
    hit5: mean((r) => Number(r.rank >= 0 && r.rank < 5)),
    mrr10: mean((r) => (r.rank >= 0 && r.rank < 10 ? 1 / (r.rank + 1) : 0)),
    p5: mean((r) => r.p5),
    negNoWords: neg.filter((r) => !r.worded).length / (neg.length || 1),
  };
});
const worse = (name: string) =>
  results[name]!.flatMap((r, i) => {
    const before = results.current![i]!;
    const rankOf = (x: Result) => (x.rank < 0 ? Infinity : x.rank);
    const c = cases[i]!;
    return c.accept && rankOf(r) > rankOf(before) && rankOf(before) < 5
      ? [`${c.id} "${c.query}": rank ${before.rank} -> ${r.rank}`]
      : [];
  });

if (args.includes("--json")) console.log(JSON.stringify({ model, set, summary, results }, null, 1));
else {
  console.log(`set ${set}: ${cases.length} cases, ${entries.length} shelf entries, model ${model}`);
  console.log("method                 hit@1  hit@5  MRR@10  P@5   neg-no-word-rows");
  for (const s of summary)
    console.log(
      `${s.method.padEnd(22)} ${s.hit1.toFixed(2)}   ${s.hit5.toFixed(2)}   ${s.mrr10.toFixed(3)}   ${s.p5.toFixed(2)}  ${s.negNoWords.toFixed(2)}`,
    );
  for (const name of Object.keys(METHODS).filter((m) => m !== "current")) {
    const w = worse(name);
    if (w.length) console.log(`${name} worse than current (was in top 5): ${w.join("; ")}`);
  }
  if (args.includes("--cases"))
    for (const [i, c] of cases.entries()) {
      console.log(`
${c.id} ${c.type ?? "-"} "${c.query}" meaning ${results.meaning![i]!.cos}`);
      for (const name of [
        "current",
        "meaning",
        ...(flag("--show") ?? "").split(",").filter(Boolean),
      ])
        console.log(
          `  ${name}: rank ${results[name]![i]!.rank}  ${results[name]![i]!.top.join(" ; ")}`,
        );
    }
}
