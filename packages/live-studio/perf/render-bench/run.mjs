import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { acquireGpuRenderLock } from "../../src/gpu-lock.mjs";
import { BLOCKING, QUICK_FILMS, STEPS } from "./cases.mjs";
import { editWork, prepareWork, resetWork } from "./films.mjs";
import { accountRun, benchEnv, measure } from "./measure.mjs";
import { appendRow, turnFits } from "./plan.mjs";

const OWN_LIMIT_S = 20 * 60;
const TOTAL_LIMIT_S = 7 * 60 * 60;
const BLOCKING_LIMIT_S = 5 * 60;
const HOLD_LIMIT_S = 10 * 60;
const QUEUE_LOOK_MS = 200;
const PRIVATE_LOCK_STARTS_IN_S = 10;
const PAST_STOP_S = 10 * 60;

const average = (list, key) => {
  const values = list.map((s) => s[key]).filter((v) => typeof v === "number");
  return values.length ? +(values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(2) : null;
};

const LOAD_KEYS = ["cpu", "otherCpu", "freeRamMb", "otherChromes", "defenderCores", "gpu", "vramMb"];
const summaryOf = (samples) => Object.fromEntries(LOAD_KEYS.map((key) => [key, average(samples, key)]));

const loadOf = (result) => {
  const waits = result.holds.map((hold) => [
    hold.askedAt ?? result.tickets.find((t) => t.pid === hold.pid)?.askedAt ?? hold.startedAt,
    hold.startedAt,
  ]);
  const working = result.samples.filter((s) => !waits.some(([from, to]) => s.t > from && s.t < to));
  return { before: summaryOf(result.before), during: summaryOf(working) };
};

const vramOf = (result) => {
  const peaks = result.samples.map((s) => s.vramMb).filter((v) => typeof v === "number");
  const base = result.before.at(-1)?.vramMb;
  if (!peaks.length || typeof base !== "number") return { vramPeakMb: null, vramRiseMb: null };
  const peak = Math.max(...peaks);
  return { vramPeakMb: peak, vramRiseMb: peak - base };
};

export const phasesOf = (log) => {
  const line = log.split(/\r?\n/).findLast((l) => l.startsWith("time: "));
  if (!line) return null;
  const work = line.slice(line.indexOf("work: ") + 6);
  return Object.fromEntries(
    [...work.matchAll(/(?:\d+ )?([a-z][a-z +]*?) (\d+(?:\.\d+)?)s\b/g)].map((m) => [m[1].trim(), +m[2]]),
  );
};

const plainCheck = (log, roots) => {
  let text = log.replaceAll("\\", "/");
  for (const root of roots) text = text.replaceAll(root.replaceAll("\\", "/"), "<root>");
  return text
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("time: ") && !line.startsWith("$ "))
    .join("\n")
    .replace(/\b\d+(\.\d+)?\s?(ms|s)\b/g, "<time>");
};

const keepOutputs = ({ step, result, log, work, checkout, into }) => {
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  if (!step.output) {
    writeFileSync(join(into, "check.txt"), plainCheck(log, [work, checkout]));
    return { files: ["check.txt"], fileMs: null };
  }
  const found = result.files.filter((f) => step.output.test(f.file));
  for (const f of found) {
    const name = f.file.split("/").pop();
    copyFileSync(join(work, "renders", f.file), join(into, name));
  }
  const fresh = found.filter((f) => f.mtimeMs >= result.startMs).map((f) => f.mtimeMs);
  return { files: found.map((f) => f.file.split("/").pop()), fileMs: fresh.length ? Math.max(...fresh) : null };
};

const passed = (step, result, files) =>
  !result.timedOut && (step.output ? result.exit === 0 && files.length > 0 : result.exit === 0 || result.exit === 1);

const ownCpuS = (result) => +(result.cpuS - result.waitCpuS).toFixed(2);

const rowOf = ({ ctx, unit, id, result, work, into }) => {
  const step = STEPS[id];
  const log = readFileSync(`${into}.log`, "utf8");
  const { files, fileMs } = keepOutputs({
    step,
    result,
    log,
    work,
    checkout: ctx.sides[unit.side].checkout,
    into,
  });
  const ok = passed(step, result, files);
  const times = accountRun({ ...result, fileMs });
  return {
    ...unit,
    ok,
    at: new Date(result.startMs).toISOString(),
    sha: ctx.sides[unit.side].sha,
    ...times,
    exitMs: result.endMs - result.startMs,
    exit: result.exit,
    cpuS: ownCpuS(result),
    queueCpuS: result.waitCpuS,
    peakMb: result.peakMb,
    readMb: result.readMb,
    processes: result.processes,
    leftovers: result.leftovers,
    ...vramOf(result),
    phases: phasesOf(log),
    load: loadOf(result),
    files,
    ...(ok ? {} : { timedOut: result.timedOut, tail: log.slice(-1500) }),
  };
};

const sideDirs = (ctx, side, film) => ({
  cache: join(ctx.home, "cache", side, film),
  tmp: join(ctx.home, "tmp", side, film),
});

const envFor = (ctx, side, film, lockPath) => {
  const dirs = sideDirs(ctx, side, film);
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  return benchEnv(process.env, { ...dirs, lockPath, chrome: ctx.chrome, swiftshader: ctx.quick });
};

const argvOf = (step, film) => [process.execPath, ...step.argv(film)];

const cold = (dir) => !existsSync(dir) || !readdirSync(dir).length;

const work = (ctx, side, film, as = film) =>
  prepareWork({
    home: ctx.home,
    checkout: ctx.sides[side].checkout,
    side,
    name: film,
    as,
    manifest: ctx.manifests[film],
  });

const run = async (ctx, { side, film, id, dir, label, lockPath, startAt, signal, limitS = TOTAL_LIMIT_S, spec = ctx.films[film] }) => {
  const step = STEPS[id];
  return measure({
    argv: argvOf(step, spec),
    cwd: dir,
    env: envFor(ctx, side, film, lockPath),
    lockPath,
    out: `${label}.result.json`,
    log: `${label}.log`,
    ownLimitS: OWN_LIMIT_S,
    holdLimitS: HOLD_LIMIT_S,
    signal,
    totalLimitS: ctx.until ? Math.min(limitS, Math.max(0, ctx.until - Date.now()) / 1000 + PAST_STOP_S) : limitS,
    startAt,
  });
};

const madeFile = (dir) => join(dir, "renders", "bench-made.json");
const codeOf = (dir) => createHash("sha1").update(readFileSync(join(dir, "src/scene.ts"))).digest("hex");
const markMade = (dir, id) => {
  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(madeFile(dir), JSON.stringify({ like: STEPS[id].needs ?? id, code: codeOf(dir) }));
};
const holds = (dir, id) => {
  if (!existsSync(madeFile(dir))) return false;
  const made = JSON.parse(readFileSync(madeFile(dir), "utf8"));
  return made.like === id && made.code === codeOf(dir);
};

const sharedTurn = (ctx, what) =>
  acquireGpuRenderLock({
    film: "render-bench",
    what,
    lockPath: ctx.lockPath,
    isStopped: () => Boolean(ctx.until) && Date.now() > ctx.until + PAST_STOP_S * 1000,
    log: (line) => ctx.say(`  ${line.split("\nnext: ")[0]}`),
  });

const asksForGpu = (lockPath) => {
  const queue = `${lockPath}.queue`;
  return existsSync(queue) && readdirSync(queue).some((name) => name.endsWith(".ticket"));
};

const reachesQueue = async (lockPath, done) => {
  let ended = false;
  const end = () => (ended = true);
  done.then(end, end);
  while (!ended && !asksForGpu(lockPath)) await new Promise((look) => setTimeout(look, QUEUE_LOOK_MS));
  return !ended;
};

const runTurn = async (ctx, jobs, what, onResult) => {
  const gates = [];
  const running = [];
  const abort = new AbortController();
  let shared = null,
    split = false;
  try {
    for (const job of jobs) {
      const lockPath = join(ctx.home, "tmp", `turn-${job.side}.lock`);
      rmSync(`${lockPath}.queue`, { recursive: true, force: true });
      const gate = await acquireGpuRenderLock({ film: "render-bench", what: "own turn", lockPath, log: () => {} });
      gates.push(gate);
      const done = run(ctx, { ...job, lockPath, signal: abort.signal });
      done.catch(() => {});
      running.push({ done, gate, queued: await reachesQueue(lockPath, done) });
    }
    let firstMs = null;
    const results = [];
    for (const [i, job] of running.entries()) {
      if (job.queued) {
        if (shared && !turnFits(firstMs)) {
          shared.release();
          shared = null;
          split = true;
        }
        shared ??= await sharedTurn(ctx, what);
      }
      const from = Date.now();
      job.gate.release();
      results.push(await job.done);
      firstMs ??= Date.now() - from;
      onResult?.(results[i], i, split);
    }
    return results;
  } finally {
    abort.abort();
    await Promise.allSettled(running.map((job) => job.done));
    shared?.release();
    for (const gate of gates) gate.release();
  }
};

const prime = async (ctx, unit, dirs, sides, id, what) => {
  if (!sides.length) return true;
  ctx.say(`  priming ${what} of ${unit.film} (${sides.join(" and ")}), not measured`);
  const jobs = sides.map((side) => ({
    side,
    film: unit.film,
    id,
    dir: dirs[side],
    label: join(ctx.runDir, `prime-${side}`),
  }));
  const results = await runTurn(ctx, jobs, `${unit.film} priming`);
  return results.every((result, i) => {
    const ok = result.exit === 0 && !result.timedOut;
    if (ok) markMade(dirs[sides[i]], id);
    return ok;
  });
};

const arrange = async (ctx, unit, dirs) => {
  const { before, needs, output } = STEPS[unit.step];
  const reset = (side) => resetWork({ home: ctx.home, name: unit.film, work: dirs[side] });
  const lacking = needs ? unit.order.filter((side) => !holds(dirs[side], needs)) : [];
  if (!(await prime(ctx, unit, dirs, lacking, needs, "the earlier render"))) return false;
  if (before === "editCode") for (const side of unit.order) editWork({ work: dirs[side] });
  if (before !== "wipeAll" && before !== "wipeOutputs") return true;
  for (const side of unit.order) reset(side);
  if (before === "wipeAll") {
    for (const folder of unit.order.flatMap((side) => Object.values(sideDirs(ctx, side, unit.film))))
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return true;
  }
  const unwarmed = ctx.quick || !output ? [] : unit.order.filter((side) => cold(sideDirs(ctx, side, unit.film).cache));
  if (!(await prime(ctx, unit, dirs, unwarmed, unit.step, "the shader cache"))) return false;
  for (const side of unwarmed) reset(side);
  return true;
};

const unlessStopped = (run) => async (ctx, unit) => {
  try {
    return await run(ctx, unit);
  } catch (error) {
    if (!ctx.until || Date.now() < ctx.until) throw error;
    ctx.say(`  stopped while waiting for a turn: ${error.message}`);
    return false;
  }
};

export const runUnit = unlessStopped(async (ctx, unit) => {
  const { film, step: id, rep, order } = unit;
  const pair = `${rep}-${Date.now()}`;
  const pastStop = () => ctx.until && Date.now() > ctx.until;
  const dirs = Object.fromEntries(order.map((side) => [side, work(ctx, side, film)]));
  if (!(await arrange(ctx, unit, dirs))) {
    if (!pastStop())
      appendRow(ctx.rowsFile, { film, step: id, rep, side: order[0], pair, ok: false, tail: "the priming render failed" });
    return false;
  }
  const base = join(ctx.runDir, "out", film, id);
  mkdirSync(base, { recursive: true });
  const jobs = order.map((side) => ({ side, film, id, dir: dirs[side], label: join(base, `${side}-${rep}`) }));
  let ok = true;
  await runTurn(ctx, jobs, `${film} ${id}`, (result, i, split) => {
    const side = order[i];
    if (result.timedOut && pastStop()) return;
    const of = { film, step: id, rep, side, pair, split };
    const row = rowOf({ ctx, unit: of, id, result, work: dirs[side], into: jobs[i].label });
    appendRow(ctx.rowsFile, row);
    if (row.ok) markMade(dirs[side], id);
    ok &&= row.ok;
    ctx.say(
      `  ${film}/${id} ${side}#${rep}: ${row.ok ? "" : "FAILED "}${(row.ownMs / 1000).toFixed(1)} s, ` +
        `${row.cpuS} CPU s, lock ${(row.heldMs / 1000).toFixed(1)} s` +
        `${split ? ", in its own turn" : ""}` +
        `${row.waitMs > 500 ? `, ${(row.waitMs / 1000).toFixed(0)} s waiting` : ""}` +
        `${row.leftovers ? `, ${row.leftovers} processes left behind (killed)` : ""}`,
    );
  });
  return ok;
});

const blockingSide = async (ctx, unit, { side, pair, split }) => {
  const step = STEPS[BLOCKING.step];
  const spec = QUICK_FILMS[BLOCKING.film];
  const sessions = Array.from({ length: BLOCKING.sessions }, (_, i) => {
    const film = `${BLOCKING.film}-${i + 1}`;
    const dir = work(ctx, side, BLOCKING.film, film);
    resetWork({ home: ctx.home, name: BLOCKING.film, work: dir });
    return { film, dir };
  });
  const base = join(ctx.runDir, "out", "blocking");
  mkdirSync(base, { recursive: true });
  const lockPath = join(ctx.home, "tmp", "blocking.lock");
  const startAt = Date.now() / 1000 + PRIVATE_LOCK_STARTS_IN_S;
  const results = await Promise.all(
    sessions.map(({ film, dir }) =>
      run(ctx, {
        side,
        film,
        spec,
        id: BLOCKING.step,
        dir,
        label: join(base, `${side}-${unit.rep}-${film}`),
        lockPath,
        startAt,
        limitS: BLOCKING_LIMIT_S,
      }),
    ),
  );
  const each = results.map((result, i) => {
    const { film, dir } = sessions[i];
    const into = join(base, film, `${side}-${unit.rep}`);
    const log = readFileSync(join(base, `${side}-${unit.rep}-${film}.log`), "utf8");
    const { files, fileMs } = keepOutputs({ step, result, log, work: dir, checkout: ctx.sides[side].checkout, into });
    const times = accountRun({ ...result, fileMs });
    return {
      film,
      ok: passed(step, result, files),
      startMs: result.startMs,
      fileMs: (fileMs ?? result.endMs) - startAt * 1000,
      waitMs: times.waitMs,
      heldMs: times.heldMs,
      cpuS: ownCpuS(result),
      peakMb: result.peakMb,
      files,
      load: loadOf(result),
    };
  });
  const done = each.map((s) => s.fileMs);
  const total = (key) => +each.reduce((sum, s) => sum + s[key], 0).toFixed(2);
  const row = {
    film: unit.film,
    step: unit.step,
    rep: unit.rep,
    side,
    pair,
    split,
    ok: each.every((s) => s.ok),
    at: new Date(startAt * 1000).toISOString(),
    sha: ctx.sides[side].sha,
    firstMs: Math.min(...done),
    lastMs: Math.max(...done),
    lateStartMs: Math.max(0, ...each.map((s) => s.startMs - startAt * 1000)),
    cpuS: total("cpuS"),
    heldMs: total("heldMs"),
    sessions: each,
  };
  appendRow(ctx.rowsFile, row);
  ctx.say(
    `  blocking ${side}#${unit.rep}: ${row.ok ? "" : "FAILED "}first file ${(row.firstMs / 1000).toFixed(1)} s, last ${(row.lastMs / 1000).toFixed(1)} s` +
      `; waits ${each.map((s) => `${s.film} ${(s.waitMs / 1000).toFixed(0)} s`).join(", ")}`,
  );
  return row.ok;
};

export const runBlocking = unlessStopped(async (ctx, unit) => {
  const pair = `${unit.rep}-${Date.now()}`;
  let shared = null,
    firstMs = null,
    split = false,
    ok = true;
  try {
    for (const side of unit.order) {
      if (shared && !turnFits(firstMs)) {
        shared.release();
        shared = null;
        split = true;
      }
      shared ??= await sharedTurn(ctx, "blocking case");
      const from = Date.now();
      ok = (await blockingSide(ctx, unit, { side, pair, split })) && ok;
      firstMs ??= Date.now() - from;
    }
  } finally {
    shared?.release();
  }
  return ok;
});
