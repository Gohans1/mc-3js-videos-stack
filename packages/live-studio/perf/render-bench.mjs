#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { defaultGpuLockPath } from "../src/gpu-lock.mjs";
import { BLOCKING, FILMS, GROUPS, QUICK_FILMS, QUICK_GROUPS, STEPS } from "./render-bench/cases.mjs";
import { assertCleanCheckout, freezeFilm, removeWork, WORK_PREFIX } from "./render-bench/films.mjs";
import { benchHash, fileHash, hashOf, sideSha } from "./render-bench/fingerprint.mjs";
import { assertBenchHome, claimFolder } from "./render-bench/home.mjs";
import { pendingUnits, planUnits, readRows, TURN_CAP_MS } from "./render-bench/plan.mjs";
import { failures, FORMAT, report, reportText, rowProblems, scoreRow } from "./render-bench/report.mjs";
import { runBlocking, runUnit } from "./render-bench/run.mjs";
import { MIN_PAIRS } from "./stats.mjs";

const PERF = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(PERF, "../../..");
const SCORES = join(PERF, "render-scores.jsonl");

const HELP = `What one render costs from command to file, one checkout (a, the base) against another (b).
  bun packages/live-studio/perf/render-bench.mjs --a <checkout> --b <checkout> [options]   run, then report
  ... report --run <name>      the tables again from the saved runs, no render
  ... row --run <name>         add side b of a run to perf/render-scores.jsonl (one line per accepted commit)
  ... clean [--all]            remove the work copies in the run's checkouts; --all also frozen films, caches and runs
                               (checkouts stay: git worktree remove <path>)
A checkout is a worktree at one commit with bun install done and no films of its own: the bench writes
films/_rb-* into it. Never the main checkout.
  --n ${MIN_PAIRS}              pairs of each case, fixed when the run starts; under ${MIN_PAIRS} nothing can be called a gain or a loss
  --films a,b        ${Object.keys(FILMS).join(", ")} (default all)
  --cases a,b        ${Object.keys(GROUPS).join(", ")}, blocking (default all). one case by its name
                     (still-first) works too. blocking = four tiny test-page films asked for a still at the same moment, on the GPU
  --until 18:30      start no unit after this local time (--hours 3 likewise); the same command later goes on
  --run <name>       the folder of the saved runs (default <sha a>-<sha b>); runs are appended one by one
  --home <dir>       frozen films, caches, runs (default RENDER_BENCH_HOME, else ~/.render-bench). The bench deletes
                     files there: an empty folder or an earlier home, outside every git checkout. Keep it outside
                     virus-scanned folders
  --films-from <dir> the checkout whose films/ and templates/ are frozen, once (default the main checkout)
  --chrome <exe>     the headless Chrome both sides use (default the vault of --films-from)
  --quick            a tiny test page on SwiftShader, one Chrome at a time, a few minutes, no GPU lock.
                     Shows changes in build, launch, upload of nothing and CPU overhead. Cannot show GPU draw
                     time, shader link, real assets, memory or the queue.
A turn: the bench takes the shared GPU lock, then runs both sides of a pair, each whole command under it, and gives
it back. A pair that cannot fit ${TURN_CAP_MS / 60_000} minutes takes two turns and is marked split. Priming takes its own turn.
Words: faster/slower (wall), less/more CPU, less/more lock time. A gain is said only after a second set of pairs,
run by itself, shows it again. Exit 1 when a case is BROKEN on b, a picture changed, or a case (blocking too) got
slower, used more CPU or held the lock longer.`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    a: { type: "string" },
    b: { type: "string" },
    n: { type: "string" },
    films: { type: "string" },
    cases: { type: "string" },
    until: { type: "string" },
    hours: { type: "string" },
    run: { type: "string" },
    home: { type: "string" },
    "films-from": { type: "string" },
    chrome: { type: "string" },
    quick: { type: "boolean" },
    all: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});

const fail = (message) => {
  console.error(message);
  process.exit(2);
};
const orFail = (action) => {
  try {
    return action();
  } catch (error) {
    return fail(error.message);
  }
};
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}
const command = positionals[0] ?? "run";
if (!["run", "report", "row", "clean"].includes(command)) fail(`unknown command ${command}\n${HELP}`);

const git = (checkout, ...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
const mainCheckout = () => git(ROOT, "worktree", "list", "--porcelain").split(/\r?\n/)[0].slice("worktree ".length);
const home = orFail(() => assertBenchHome(opt.home ?? process.env.RENDER_BENCH_HOME ?? join(homedir(), ".render-bench")));
const runsDir = join(home, "runs");

const readConfig = (name) => {
  const file = join(runsDir, name, "bench.json");
  if (!existsSync(file)) fail(`no run ${name} in ${runsDir} (there: ${existsSync(runsDir) ? readdirSync(runsDir).join(", ") : "none"})`);
  return JSON.parse(readFileSync(file, "utf8"));
};

const QUICK_NOTE =
  "QUICK: a tiny page on SwiftShader. It cannot show GPU draw time, shader link, asset upload, memory or queueing of real films.";

const reportOf = async (name) => {
  const runDir = join(runsDir, name);
  try {
    return await report({ runDir, config: readConfig(name) });
  } catch (error) {
    return fail(error.message);
  }
};

const print = async (name) => {
  const runDir = join(runsDir, name);
  const found = await reportOf(name);
  const text = reportText(found, found.config.quick ? QUICK_NOTE : "");
  writeFileSync(join(runDir, "report.txt"), `${text}\n`);
  writeFileSync(join(runDir, "report.json"), JSON.stringify(found, null, 1));
  console.log(text);
  console.log(`\nsaved: ${join(runDir, "report.txt")}`);
  return found;
};

const size = (dir) => {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
    const path = join(dir, e.name);
    if (e.isSymbolicLink()) return sum;
    return sum + (e.isDirectory() ? size(path) : statSync(path).size);
  }, 0);
};
const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;

const claimCheckouts = (checkouts) => {
  for (const checkout of new Set(checkouts)) orFail(() => claimFolder(join(checkout, "films")));
};

if (command === "clean") {
  orFail(() => claimFolder(home));
  const configs = (existsSync(runsDir) ? readdirSync(runsDir) : []).map(readConfig);
  const checkouts = [...new Set(configs.flatMap((config) => Object.values(config.sides).map((side) => side.checkout)))];
  claimCheckouts(checkouts.filter((checkout) => existsSync(join(checkout, "films"))));
  for (const checkout of checkouts) {
    const films = join(checkout, "films");
    if (!existsSync(films)) continue;
    for (const name of readdirSync(films).filter((f) => f.startsWith(WORK_PREFIX)))
      console.log(`removed ${removeWork(join(films, name))}`);
  }
  if (opt.all)
    for (const sub of ["films", "runs", "cache", "tmp"]) {
      const dir = join(home, sub);
      console.log(`removed ${dir} (${gb(size(dir))})`);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  process.exit(0);
}

if (command === "report" || command === "row") {
  if (!opt.run) fail(`${command} needs --run <name>`);
  const found = await print(opt.run);
  if (command === "row") {
    const problems = rowProblems(found);
    if (problems.length) fail(`no row: ${problems.join("; ")}`);
    appendFileSync(SCORES, `${JSON.stringify(scoreRow(found))}\n`);
    console.log(`added ${found.config.sides.b.sha.slice(0, 9)} to ${SCORES}`);
  }
  process.exit(0);
}

if (!opt.a || !opt.b) fail(`--a <checkout> and --b <checkout> are needed\n${HELP}`);
const quick = Boolean(opt.quick);
const catalog = quick ? QUICK_FILMS : FILMS;
const films = opt.films?.split(",") ?? Object.keys(catalog);
for (const film of films) if (!catalog[film]) fail(`no film ${film}: ${Object.keys(catalog).join(", ")}`);
const asked = opt.cases?.split(",") ?? (quick ? QUICK_GROUPS : [...Object.keys(GROUPS), "blocking"]);
for (const c of asked) if (!GROUPS[c] && !STEPS[c] && c !== "blocking") fail(`no case ${c}: ${Object.keys(GROUPS).join(", ")}, blocking`);
if (quick && asked.includes("blocking")) fail("--quick runs one software Chrome at a time: no blocking case");
const steps = [...new Set(asked.flatMap((c) => GROUPS[c] ?? (STEPS[c] ? [c] : [])))];
const planned = films.flatMap((film) => steps.map((step) => ({ film, step })));
const blocking = asked.includes("blocking");
const askedN = opt.n === undefined ? null : Number(opt.n);
if (askedN !== null && (!Number.isInteger(askedN) || askedN < 1)) fail(`--n takes a whole number, got ${opt.n}`);

const until = (() => {
  if (opt.hours) return Date.now() + Number(opt.hours) * 3_600_000;
  if (!opt.until) return null;
  const [h, m] = opt.until.split(":").map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  return at.getTime() > Date.now() ? at.getTime() : at.getTime() + 86_400_000;
})();
if (until !== null && !Number.isFinite(until)) fail("--until takes HH:MM and --hours a number");

const sideOf = (dir) => {
  const checkout = resolve(dir);
  if (!existsSync(join(checkout, "packages/live-studio/render.mjs"))) fail(`${checkout} is not a checkout of this repo`);
  orFail(() => assertCleanCheckout(checkout));
  return { checkout, sha: sideSha(checkout) };
};
const sides = { a: sideOf(opt.a), b: sideOf(opt.b) };
orFail(() => claimFolder(home));
claimCheckouts([sides.a.checkout, sides.b.checkout]);

const from = resolve(opt["films-from"] ?? mainCheckout());
const chrome =
  opt.chrome ?? process.env.CHROME ?? join(from, "vault/tools/chrome-headless-shell/chrome-headless-shell.exe");
if (!existsSync(chrome)) fail(`no headless Chrome at ${chrome}: pass --chrome`);

const frozen = (film) => {
  const spec = film === BLOCKING.film && !films.includes(film) ? QUICK_FILMS[film] : catalog[film];
  return freezeFilm({ home, name: film, spec, from: QUICK_FILMS[film] ? ROOT : from });
};
const manifests = Object.fromEntries(
  [...films, ...(blocking ? [BLOCKING.film] : [])].map((film) => [film, orFail(() => frozen(film))]),
);
const bytes = Object.values(manifests).reduce((sum, m) => sum + m.bytes, 0);
console.log(
  `frozen films in ${join(home, "films")}: ${gb(bytes)}, copied once more into each checkout (${gb(bytes * 2)}); remove with: bun packages/live-studio/perf/render-bench.mjs clean --all --home ${home}`,
);

const filmPrint = (manifest) => hashOf(JSON.stringify(manifest.files));
const fingerprint = {
  bench: benchHash(),
  chrome: fileHash(chrome),
  a: sides.a.sha,
  b: sides.b.sha,
  quick: String(quick),
  films: Object.fromEntries(Object.entries(manifests).map(([name, manifest]) => [name, filmPrint(manifest)])),
};
const differences = (before, now) => [
  ...["bench", "chrome", "a", "b", "quick"].filter((key) => before[key] !== now[key]),
  ...Object.keys(now.films).filter((film) => before.films[film] && before.films[film] !== now.films[film]),
];

const short = (side) => side.sha.replace(/^(.{9})[0-9a-f]*/, "$1");
const name = opt.run ?? `${quick ? "quick-" : ""}${short(sides.a)}-${short(sides.b)}`;
const runDir = join(runsDir, name);
const configFile = join(runDir, "bench.json");
const config = { format: FORMAT, sides, planned, blocking, n: askedN ?? MIN_PAIRS, quick, fingerprint };
if (existsSync(configFile)) {
  const before = readConfig(name);
  if (before.format !== FORMAT) fail(`run ${name} was made by another version of render-bench: pass another --run`);
  if (askedN !== null && askedN !== before.n) fail(`run ${name} was planned with ${before.n} pairs and keeps that: pass another --run`);
  const changed = differences(before.fingerprint, fingerprint);
  if (changed.length)
    fail(`run ${name} cannot go on, what decides its numbers changed (${changed.join(", ")}): pass another --run`);
  const known = new Set(before.planned.map((job) => `${job.film}/${job.step}`));
  config.planned = [...before.planned, ...planned.filter((job) => !known.has(`${job.film}/${job.step}`))];
  config.blocking ||= before.blocking;
  config.n = before.n;
  config.fingerprint.films = { ...before.fingerprint.films, ...fingerprint.films };
}
mkdirSync(runDir, { recursive: true });
writeFileSync(configFile, JSON.stringify(config, null, 1));

const ctx = {
  home,
  runDir,
  rowsFile: join(runDir, "runs.jsonl"),
  sides,
  quick,
  chrome,
  until,
  manifests,
  films: Object.fromEntries(films.map((film) => [film, catalog[film]])),
  lockPath: defaultGpuLockPath(),
  say: (line) => console.log(`${new Date().toTimeString().slice(0, 8)} ${line}`),
};

const assertUnchanged = (unit) => {
  const film = unit.step === "blocking" ? BLOCKING.film : unit.film;
  const now = {
    bench: benchHash(),
    chrome: fileHash(chrome),
    a: sideSha(sides.a.checkout),
    b: sideSha(sides.b.checkout),
    quick: String(quick),
    films: { [film]: filmPrint(orFail(() => frozen(film))) },
  };
  const changed = differences(fingerprint, now);
  if (changed.length) fail(`stopped: what decides the numbers changed during the run (${changed.join(", ")})`);
};

const stopped = () => until !== null && Date.now() >= until;

const runAll = async (units) => {
  const left = pendingUnits(units, readRows(ctx.rowsFile));
  ctx.say(`run ${name}: ${left.length} of ${units.length} units to do${until ? `, none starts after ${new Date(until).toTimeString().slice(0, 5)}` : ""}`);
  for (const [i, unit] of left.entries()) {
    if (!pendingUnits([unit], readRows(ctx.rowsFile)).length) continue;
    if (stopped()) {
      ctx.say("stop time reached: the same command goes on from here");
      return;
    }
    assertUnchanged(unit);
    ctx.say(`unit ${i + 1}/${left.length}: ${unit.film} ${unit.step} pair ${unit.rep}, ${unit.order.join(" then ")}`);
    if (unit.step === "blocking") await runBlocking(ctx, unit);
    else await runUnit(ctx, unit);
  }
};

const blockingCase = { film: "blocking", step: "blocking" };
await runAll(planUnits({ cases: [...planned, ...(blocking ? [blockingCase] : [])], n: config.n }));
const claims = (await reportOf(name)).claims.filter(
  (claim) => (claim.step === "blocking" ? blocking : planned.some((job) => job.film === claim.film && job.step === claim.step)),
);
if (claims.length && !stopped()) {
  ctx.say(`a gain was seen in ${claims.length} case(s): a second set of ${config.n} pairs has to show it again`);
  await runAll(planUnits({ cases: claims, n: config.n, from: config.n }));
}
const found = await print(name);
process.exit(failures(found).length ? 1 : 0);
