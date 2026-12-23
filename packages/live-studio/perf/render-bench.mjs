#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { defaultGpuLockPath } from "../src/gpu-lock.mjs";
import { BLOCKING, FILMS, GROUPS, QUICK_FILMS, QUICK_GROUPS, STEPS } from "./render-bench/cases.mjs";
import { assertCleanCheckout, freezeFilm, removeWork, WORK_PREFIX } from "./render-bench/films.mjs";
import { assertBenchHome, claimFolder } from "./render-bench/home.mjs";
import { pendingUnits, planUnits, readRows, TURN_CAP_MS } from "./render-bench/plan.mjs";
import { report, reportText, scoreRow } from "./render-bench/report.mjs";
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
  --n 5              pairs of each case; under 5 nothing can be called faster or slower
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
Real films render through the shared GPU lock: both sides of a pair build first, then run back to back in one
turn, one place in the queue. A pair that cannot fit ${TURN_CAP_MS / 60_000} minutes takes two turns and is marked split. Priming takes its
own turn. A wait in a queue is taken out of the wall and CPU time. Wall time is the goal; CPU seconds and lock
seconds get their own word. Exit 1 when a picture changed or a case got slower, used more CPU or held the lock longer.`;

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
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}
const command = positionals[0] ?? "run";
if (!["run", "report", "row", "clean"].includes(command)) fail(`unknown command ${command}\n${HELP}`);

const git = (checkout, ...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
const mainCheckout = () => git(ROOT, "worktree", "list", "--porcelain").split(/\r?\n/)[0].slice("worktree ".length);
const orFail = (action) => {
  try {
    return action();
  } catch (error) {
    return fail(error.message);
  }
};
const home = orFail(() => assertBenchHome(opt.home ?? process.env.RENDER_BENCH_HOME ?? join(homedir(), ".render-bench")));
const runsDir = join(home, "runs");

const sideOf = (dir) => {
  const checkout = resolve(dir);
  if (!existsSync(join(checkout, "packages/live-studio/render.mjs"))) fail(`${checkout} is not a checkout of this repo`);
  try {
    assertCleanCheckout(checkout);
  } catch (error) {
    fail(error.message);
  }
  const measured = ["--", "packages", "scripts", "package.json", "templates"];
  const status = git(checkout, "status", "--porcelain", ...measured);
  const edits = status && createHash("sha256").update(status + git(checkout, "diff", "HEAD", ...measured)).digest("hex");
  return { checkout, sha: git(checkout, "rev-parse", "HEAD") + (edits ? `+${edits.slice(0, 6)}` : "") };
};

const readConfig = (name) => {
  const file = join(runsDir, name, "bench.json");
  if (!existsSync(file)) fail(`no run ${name} in ${runsDir} (there: ${existsSync(runsDir) ? readdirSync(runsDir).join(", ") : "none"})`);
  return JSON.parse(readFileSync(file, "utf8"));
};

const QUICK_NOTE =
  "QUICK: a tiny page on SwiftShader. It cannot show GPU draw time, shader link, asset upload, memory or queueing of real films.";

const print = async (name) => {
  const runDir = join(runsDir, name);
  const config = readConfig(name);
  const found = await report({ runDir, config });
  const text = reportText(found, config.quick ? QUICK_NOTE : "");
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

const workCopies = (config) =>
  Object.values(config.sides).flatMap(({ checkout }) => {
    const films = join(checkout, "films");
    if (!existsSync(films)) return [];
    return readdirSync(films)
      .filter((f) => f.startsWith(WORK_PREFIX))
      .map((f) => join(films, f));
  });

if (command === "clean") {
  orFail(() => claimFolder(home));
  const names = existsSync(runsDir) ? readdirSync(runsDir) : [];
  for (const name of names)
    for (const work of workCopies(readConfig(name))) console.log(`removed ${removeWork(work)}`);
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
    if (found.config.quick) fail("a quick run is not a scoreboard row");
    const short = [...found.cases, ...(found.blocking ? [{ id: "blocking", n: found.blocking.first.n }] : [])]
      .filter((c) => c.n < MIN_PAIRS)
      .map((c) => `${c.id} (${c.n})`);
    if (short.length) fail(`a row needs ${MIN_PAIRS} pairs in every case of the run; not there yet: ${short.join(", ")}`);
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
const cases = [...new Set(asked.flatMap((c) => GROUPS[c] ?? (STEPS[c] ? [c] : [])))];
const blocking = asked.includes("blocking");
const n = Number(opt.n ?? 5);
if (!Number.isInteger(n) || n < 1) fail(`--n takes a whole number, got ${opt.n}`);

const until = (() => {
  if (opt.hours) return Date.now() + Number(opt.hours) * 3_600_000;
  if (!opt.until) return null;
  const [h, m] = opt.until.split(":").map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  return at.getTime() > Date.now() ? at.getTime() : at.getTime() + 86_400_000;
})();
if (until !== null && !Number.isFinite(until)) fail("--until takes HH:MM and --hours a number");

const sides = { a: sideOf(opt.a), b: sideOf(opt.b) };
orFail(() => claimFolder(home));
for (const checkout of new Set([sides.a.checkout, sides.b.checkout])) orFail(() => claimFolder(join(checkout, "films")));
const short = (side) => side.sha.replace(/^(.{9})[0-9a-f]*/, "$1");
const name = opt.run ?? `${quick ? "quick-" : ""}${short(sides.a)}-${short(sides.b)}`;
const runDir = join(runsDir, name);
mkdirSync(runDir, { recursive: true });
const configFile = join(runDir, "bench.json");
const config = { sides, films, cases, blocking, n, quick };
if (existsSync(configFile)) {
  const before = JSON.parse(readFileSync(configFile, "utf8"));
  for (const side of ["a", "b"])
    if (before.sides[side].sha !== sides[side].sha)
      fail(`run ${name} measured ${side} at ${before.sides[side].sha}, now ${sides[side].sha}: pass another --run`);
  config.films = [...new Set([...before.films, ...films])];
  config.cases = [...new Set([...before.cases, ...cases])];
  config.blocking ||= before.blocking;
  config.n = Math.max(before.n, n);
}
writeFileSync(configFile, JSON.stringify(config, null, 1));

const from = resolve(opt["films-from"] ?? mainCheckout());
const manifests = {};
for (const film of films) {
  const spec = catalog[film];
  manifests[film] = freezeFilm({ home, name: film, spec, from: quick ? ROOT : from });
}
if (blocking)
  manifests[BLOCKING.film] = freezeFilm({ home, name: BLOCKING.film, spec: QUICK_FILMS[BLOCKING.film], from: ROOT });
const bytes = Object.values(manifests).reduce((sum, m) => sum + m.bytes, 0);
console.log(
  `frozen films in ${join(home, "films")}: ${gb(bytes)}, copied once more into each checkout (${gb(bytes * 2)}); remove with: bun packages/live-studio/perf/render-bench.mjs clean --all --home ${home}`,
);

const chrome =
  opt.chrome ?? process.env.CHROME ?? join(from, "vault/tools/chrome-headless-shell/chrome-headless-shell.exe");
if (!existsSync(chrome)) fail(`no headless Chrome at ${chrome}: pass --chrome`);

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

const units = planUnits({ films, cases, n, blocking });
const left = pendingUnits(units, readRows(ctx.rowsFile));
ctx.say(`run ${name}: ${left.length} of ${units.length} units to do${until ? `, none starts after ${new Date(until).toTimeString().slice(0, 5)}` : ""}`);
let done = 0;
for (const unit of left) {
  if (until !== null && Date.now() >= until) {
    ctx.say("stop time reached: the same command goes on from here");
    break;
  }
  ctx.say(`unit ${++done}/${left.length}: ${unit.film} ${unit.step} pair ${unit.rep}, ${unit.order.join(" then ")}`);
  if (unit.step === "blocking") await runBlocking(ctx, unit);
  else await runUnit(ctx, unit);
}
const found = await print(name);
const bad = found.cases.some(
  (c) => c.picture === "changed" || c.verdict === "slower" || c.cpu.verdict === "more CPU" || c.lock.verdict === "more lock time",
);
process.exit(bad ? 1 : 0);
