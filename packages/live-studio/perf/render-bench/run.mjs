import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { acquireGpuRenderLock } from "../../src/gpu-lock.mjs";
import { BLOCKING, QUICK_FILMS, STEPS } from "./cases.mjs";
import { editWork, prepareWork, resetWork } from "./films.mjs";
import { accountRun, benchEnv, measure } from "./measure.mjs";
import { appendRow } from "./plan.mjs";

const OWN_LIMIT_S = 20 * 60;
const TOTAL_LIMIT_S = 7 * 60 * 60;
const BLOCKING_LIMIT_S = 5 * 60;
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

const rowOf = ({ ctx, unit, id, result, work, into }) => {
  const step = STEPS[id];
  const log = readFileSync(join(into, "..", `${unit.side}-${unit.rep}.log`), "utf8");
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
    step: id,
    ok,
    at: new Date(result.startMs).toISOString(),
    sha: ctx.sides[unit.side].sha,
    ...times,
    exitMs: result.endMs - result.startMs,
    exit: result.exit,
    cpuS: result.cpuS,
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

const run = async (ctx, { side, film, id, dir, label, lockPath, startAt, limitS = TOTAL_LIMIT_S, spec = ctx.films[film] }) => {
  const step = STEPS[id];
  return measure({
    argv: argvOf(step, spec),
    cwd: dir,
    env: envFor(ctx, side, film, lockPath),
    lockPath,
    out: `${label}.result.json`,
    log: `${label}.log`,
    ownLimitS: OWN_LIMIT_S,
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

const prime = async (ctx, unit, id, dir, what) => {
  ctx.say(`  priming ${what} of ${unit.film} (${unit.side}), not measured`);
  const label = join(ctx.runDir, "prime");
  const result = await run(ctx, { side: unit.side, film: unit.film, id, dir, label, lockPath: ctx.lockPath });
  const ok = result.exit === 0 && !result.timedOut;
  if (ok) markMade(dir, id);
  return ok;
};

const arrange = async (ctx, unit, dir) => {
  const { before, needs } = STEPS[unit.step];
  if (needs && !holds(dir, needs) && !(await prime(ctx, unit, needs, dir, "the earlier render"))) return false;
  if (before === "editCode") editWork({ work: dir });
  if (before !== "wipeAll" && before !== "wipeOutputs") return true;
  resetWork({ home: ctx.home, name: unit.film, work: dir });
  const dirs = sideDirs(ctx, unit.side, unit.film);
  if (before === "wipeAll")
    for (const folder of Object.values(dirs)) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  else if (!ctx.quick && STEPS[unit.step].output && cold(dirs.cache)) {
    if (!(await prime(ctx, unit, unit.step, dir, "the shader cache"))) return false;
    resetWork({ home: ctx.home, name: unit.film, work: dir });
  }
  return true;
};

export const runUnit = async (ctx, unit) => {
  const dir = work(ctx, unit.side, unit.film);
  const id = unit.step;
  const pastStop = () => ctx.until && Date.now() > ctx.until;
  if (!(await arrange(ctx, unit, dir))) {
    if (!pastStop()) appendRow(ctx.rowsFile, { ...unit, ok: false, tail: "the priming render failed: see prime.log" });
    return false;
  }
  const base = join(ctx.runDir, "out", unit.film, id);
  const into = join(base, `${unit.side}-${unit.rep}`);
  mkdirSync(base, { recursive: true });
  const result = await run(ctx, { side: unit.side, film: unit.film, id, dir, label: into, lockPath: ctx.lockPath });
  if (result.timedOut && pastStop()) return false;
  const row = rowOf({ ctx, unit, id, result, work: dir, into });
  appendRow(ctx.rowsFile, row);
  if (row.ok) markMade(dir, id);
  ctx.say(
    `  ${unit.film}/${id} ${unit.side}#${unit.rep}: ${row.ok ? "" : "FAILED "}${(row.ownMs / 1000).toFixed(1)} s` +
      `${row.waitMs > 500 ? `, ${(row.waitMs / 1000).toFixed(0)} s more in the GPU queue` : ""}` +
      `${row.leftovers ? `, ${row.leftovers} processes left behind (killed)` : ""}`,
  );
  return row.ok;
};

const PRIVATE_LOCK_STARTS_IN_S = 10;

export const runBlocking = async (ctx, unit) => {
  const step = STEPS[BLOCKING.step];
  const spec = QUICK_FILMS[BLOCKING.film];
  const sessions = Array.from({ length: BLOCKING.sessions }, (_, i) => {
    const film = `${BLOCKING.film}-${i + 1}`;
    const dir = work(ctx, unit.side, BLOCKING.film, film);
    resetWork({ home: ctx.home, name: BLOCKING.film, work: dir });
    return { film, dir };
  });
  const askedAt = Date.now();
  const gate = await acquireGpuRenderLock({
    film: "render-bench",
    what: "blocking case",
    lockPath: ctx.lockPath,
    log: (line) => ctx.say(`  ${line.split("\nnext: ")[0]}`),
  });
  const base = join(ctx.runDir, "out", "blocking");
  mkdirSync(base, { recursive: true });
  const lockPath = join(ctx.home, "tmp", "blocking.lock");
  const startAt = Date.now() / 1000 + PRIVATE_LOCK_STARTS_IN_S;
  let results;
  try {
    results = await Promise.all(
      sessions.map(({ film, dir }) =>
        run(ctx, { side: unit.side, film, spec, id: BLOCKING.step, dir, label: join(base, `${unit.side}-${unit.rep}-${film}`), lockPath, startAt, limitS: BLOCKING_LIMIT_S }),
      ),
    );
  } finally {
    gate.release();
  }
  const each = results.map((result, i) => {
    const { film, dir } = sessions[i];
    const into = join(base, film, `${unit.side}-${unit.rep}`);
    const log = readFileSync(join(base, `${unit.side}-${unit.rep}-${film}.log`), "utf8");
    const { files, fileMs } = keepOutputs({ step, result, log, work: dir, checkout: ctx.sides[unit.side].checkout, into });
    const times = accountRun({ ...result, fileMs });
    return {
      film,
      ok: passed(step, result, files),
      startMs: result.startMs,
      fileMs: (fileMs ?? result.endMs) - startAt * 1000,
      waitMs: times.waitMs,
      heldMs: times.heldMs,
      cpuS: result.cpuS,
      peakMb: result.peakMb,
      files,
      load: loadOf(result),
    };
  });
  const ok = each.every((s) => s.ok);
  const done = each.map((s) => s.fileMs);
  const row = {
    ...unit,
    step: "blocking",
    ok,
    at: new Date(startAt * 1000).toISOString(),
    sha: ctx.sides[unit.side].sha,
    firstMs: Math.min(...done),
    lastMs: Math.max(...done),
    lateStartMs: Math.max(0, ...each.map((s) => s.startMs - startAt * 1000)),
    gateWaitMs: gate.waitedMs ?? Date.now() - askedAt,
    cpuS: +each.reduce((sum, s) => sum + s.cpuS, 0).toFixed(2),
    sessions: each,
  };
  appendRow(ctx.rowsFile, row);
  ctx.say(
    `  blocking ${unit.side}#${unit.rep}: ${ok ? "" : "FAILED "}first file ${(row.firstMs / 1000).toFixed(1)} s, last ${(row.lastMs / 1000).toFixed(1)} s` +
      `; waits ${each.map((s) => `${s.film} ${(s.waitMs / 1000).toFixed(0)} s`).join(", ")}`,
  );
  return ok;
};
