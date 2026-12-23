import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { acquireGpuRenderLock } from "../../src/gpu-lock.mjs";
import { BLOCKING, QUICK_FILMS, STEPS } from "./cases.mjs";
import { editWork, isEdited, prepareWork, resetWork } from "./films.mjs";
import { accountRun, benchEnv, measure } from "./measure.mjs";
import { comparePictures, differsVisibly } from "./picture.mjs";
import { appendRow, turnFits } from "./plan.mjs";

const TURN_LIMIT_S = 10 * 60;
const COMMAND_LIMIT_S = 20 * 60;
const BLOCKING_LIMIT_S = 5 * 60;
const PRIVATE_LOCK_STARTS_IN_S = 10;
const PAST_STOP_S = 10 * 60;

const average = (list, key) => {
  const values = list.map((s) => s[key]).filter((v) => typeof v === "number");
  return values.length ? +(values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(2) : null;
};

const LOAD_KEYS = ["cpu", "otherCpu", "freeRamMb", "otherChromes", "defenderCores", "gpu", "vramMb"];
const summaryOf = (samples) => Object.fromEntries(LOAD_KEYS.map((key) => [key, average(samples, key)]));
const loadOf = (result) => ({ before: summaryOf(result.before), during: summaryOf(result.samples) });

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
  for (const f of found) copyFileSync(join(work, "renders", f.file), join(into, basename(f.file)));
  const fresh = found.filter((f) => f.mtimeMs >= result.startMs).map((f) => f.mtimeMs);
  return { files: found.map((f) => basename(f.file)), fileMs: fresh.length ? Math.max(...fresh) : null };
};

const keepBefore = (work, output, into) => {
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  const renders = join(work, "renders");
  for (const file of readdirSync(renders, { recursive: true }))
    if (output.test(file.replaceAll("\\", "/"))) copyFileSync(join(renders, file), join(into, basename(file)));
};

const sameAsBefore = async (before, into, files) => {
  for (const name of files) {
    const was = join(before, name);
    if (!existsSync(was)) return false;
    if (differsVisibly((await comparePictures(was, join(into, name))).tiles)) return false;
  }
  return true;
};

const failureOf = ({ quick, step, result, files, fileMs }) => {
  if (result.timedOut) return "killed at its time limit";
  if (step.output ? result.exit !== 0 : ![0, 1].includes(result.exit)) return `the command ended with ${result.exit}`;
  if (!step.output) return null;
  if (!files.length) return "no output was written";
  if (step.before !== "keepState" && fileMs === null) return "the output was not written again";
  if (!quick && fileMs !== null && !result.holds.length) return "a picture was drawn without taking the GPU lock";
  return null;
};

const rowOf = async ({ ctx, unit, id, result, work, into }) => {
  const step = STEPS[id];
  const log = readFileSync(`${into}.log`, "utf8");
  const { files, fileMs } = keepOutputs({ step, result, log, work, checkout: ctx.sides[unit.side].checkout, into });
  let why = failureOf({ quick: ctx.quick, step, result, files, fileMs });
  if (!why && step.before === "editCode" && (await sameAsBefore(`${into}.before`, into, files)))
    why = "the edit did not change the picture";
  return {
    ...unit,
    ok: !why,
    ...(why ? { why, tail: log.slice(-1500) } : {}),
    at: new Date(result.startMs).toISOString(),
    sha: ctx.sides[unit.side].sha,
    ...accountRun({ ...result, fileMs }),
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

const run = (ctx, { side, film, id, dir, label, lockPath, startAt, limitS, spec = ctx.films[film] }) =>
  measure({
    argv: [process.execPath, ...STEPS[id].argv(spec)],
    cwd: dir,
    env: envFor(ctx, side, film, lockPath),
    lockPath,
    out: `${label}.result.json`,
    log: `${label}.log`,
    totalLimitS: ctx.until ? Math.min(limitS, Math.max(0, ctx.until - Date.now()) / 1000 + PAST_STOP_S) : limitS,
    startAt,
  });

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

const usesGpu = (ctx, id) => !ctx.quick && STEPS[id].output !== null;

const runTurn = async (ctx, jobs, what) => {
  let shared = null,
    split = false,
    firstMs = null;
  const results = [];
  try {
    for (const job of jobs) {
      const gpu = usesGpu(ctx, job.id);
      if (gpu && shared && !turnFits(firstMs)) {
        shared.release();
        shared = null;
        split = true;
      }
      if (gpu) shared ??= await sharedTurn(ctx, what);
      const from = Date.now();
      const lockPath = join(ctx.home, "tmp", "render.lock");
      results.push(await run(ctx, { ...job, lockPath, limitS: gpu ? TURN_LIMIT_S : COMMAND_LIMIT_S }));
      firstMs ??= Date.now() - from;
    }
  } finally {
    shared?.release();
  }
  return { results, split };
};

const prime = async (ctx, unit, dirs, sides, id, what) => {
  if (!sides.length) return [];
  ctx.say(`  priming ${what} of ${unit.film} (${sides.join(" and ")}), not measured`);
  const jobs = sides.map((side) => ({
    side,
    film: unit.film,
    id,
    dir: dirs[side],
    label: join(ctx.runDir, `prime-${side}`),
  }));
  const { results } = await runTurn(ctx, jobs, `${unit.film} priming`);
  return sides.filter((side, i) => {
    const ok = !results[i].timedOut && results[i].exit === 0;
    if (ok) markMade(dirs[side], id);
    return !ok;
  });
};

const arrange = async (ctx, unit, dirs, labels) => {
  const { before, needs, output } = STEPS[unit.step];
  const manifest = ctx.manifests[unit.film];
  const reset = (side) => resetWork({ home: ctx.home, name: unit.film, work: dirs[side] });
  if (needs) {
    const lacking = unit.order.filter(
      (side) => !holds(dirs[side], needs) || (before === "editCode" && isEdited({ work: dirs[side], manifest })),
    );
    for (const side of lacking) reset(side);
    const failed = await prime(ctx, unit, dirs, lacking, needs, "the earlier render");
    if (failed.length) return failed;
  }
  if (before === "editCode")
    for (const side of unit.order) {
      keepBefore(dirs[side], output, `${labels[side]}.before`);
      editWork({ work: dirs[side], anchor: ctx.films[unit.film].anchor });
    }
  if (before !== "wipeAll" && before !== "wipeOutputs") return [];
  for (const side of unit.order) reset(side);
  if (before === "wipeAll") {
    for (const folder of unit.order.flatMap((side) => Object.values(sideDirs(ctx, side, unit.film))))
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return [];
  }
  const unwarmed = ctx.quick || !output ? [] : unit.order.filter((side) => cold(sideDirs(ctx, side, unit.film).cache));
  const failed = await prime(ctx, unit, dirs, unwarmed, unit.step, "the shader cache");
  if (failed.length) return failed;
  for (const side of unwarmed) reset(side);
  return [];
};

const unlessStopped = (run) => async (ctx, unit) => {
  try {
    await run(ctx, unit);
  } catch (error) {
    if (!ctx.until || Date.now() < ctx.until) throw error;
    ctx.say(`  stopped while waiting for a turn: ${error.message}`);
  }
};

const pastStop = (ctx) => Boolean(ctx.until) && Date.now() > ctx.until;

export const runUnit = unlessStopped(async (ctx, unit) => {
  const { film, step: id, rep, order } = unit;
  const pair = `${rep}-${Date.now()}`;
  const dirs = Object.fromEntries(order.map((side) => [side, work(ctx, side, film)]));
  const base = join(ctx.runDir, "out", film, id);
  mkdirSync(base, { recursive: true });
  const labels = Object.fromEntries(order.map((side) => [side, join(base, `${side}-${rep}`)]));
  const unready = await arrange(ctx, unit, dirs, labels);
  if (unready.length) {
    if (!pastStop(ctx))
      for (const side of unready)
        appendRow(ctx.rowsFile, { film, step: id, rep, side, pair, ok: false, why: "the priming render failed" });
    return;
  }
  const jobs = order.map((side) => ({ side, film, id, dir: dirs[side], label: labels[side] }));
  const { results, split } = await runTurn(ctx, jobs, `${film} ${id}`);
  for (const [i, result] of results.entries()) {
    const side = order[i];
    if (result.timedOut && pastStop(ctx)) continue;
    const of = { film, step: id, rep, side, pair, split };
    const row = await rowOf({ ctx, unit: of, id, result, work: dirs[side], into: labels[side] });
    appendRow(ctx.rowsFile, row);
    if (row.ok) markMade(dirs[side], id);
    ctx.say(
      `  ${film}/${id} ${side}#${rep}: ${row.ok ? "" : `FAILED (${row.why}) `}${(row.wallMs / 1000).toFixed(1)} s, ` +
        `${row.cpuS} CPU s, lock ${(row.heldMs / 1000).toFixed(1)} s` +
        `${split && i ? ", in its own turn" : ""}` +
        `${row.leftovers ? `, ${row.leftovers} processes left behind (killed)` : ""}`,
    );
  }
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
  if (results.some((result) => result.timedOut) && pastStop(ctx)) return;
  const each = results.map((result, i) => {
    const { film, dir } = sessions[i];
    const into = join(base, film, `${side}-${unit.rep}`);
    const log = readFileSync(join(base, `${side}-${unit.rep}-${film}.log`), "utf8");
    const { files, fileMs } = keepOutputs({ step, result, log, work: dir, checkout: ctx.sides[side].checkout, into });
    const why = failureOf({ quick: ctx.quick, step, result, files, fileMs });
    const { waitMs, heldMs } = accountRun({ ...result, fileMs });
    return {
      film,
      ok: !why,
      why,
      startMs: result.startMs,
      fileMs: (fileMs ?? result.endMs) - startAt * 1000,
      waitMs,
      heldMs,
      cpuS: result.cpuS,
      peakMb: result.peakMb,
      leftovers: result.leftovers,
      files,
      load: loadOf(result),
    };
  });
  const done = each.map((s) => s.fileMs);
  const total = (key) => +each.reduce((sum, s) => sum + s[key], 0).toFixed(2);
  const broke = each.find((s) => !s.ok);
  const row = {
    film: unit.film,
    step: unit.step,
    rep: unit.rep,
    side,
    pair,
    split,
    ok: !broke,
    ...(broke ? { why: `${broke.film}: ${broke.why}` } : {}),
    at: new Date(startAt * 1000).toISOString(),
    sha: ctx.sides[side].sha,
    firstMs: Math.min(...done),
    lastMs: Math.max(...done),
    lateStartMs: Math.round(Math.max(0, ...each.map((s) => s.startMs - startAt * 1000))),
    cpuS: total("cpuS"),
    heldMs: total("heldMs"),
    leftovers: total("leftovers"),
    sessions: each,
  };
  appendRow(ctx.rowsFile, row);
  ctx.say(
    `  blocking ${side}#${unit.rep}: ${row.ok ? "" : `FAILED (${row.why}) `}first file ${(row.firstMs / 1000).toFixed(1)} s, last ${(row.lastMs / 1000).toFixed(1)} s` +
      `; waits ${each.map((s) => `${s.film} ${(s.waitMs / 1000).toFixed(0)} s`).join(", ")}`,
  );
};

export const runBlocking = unlessStopped(async (ctx, unit) => {
  const pair = `${unit.rep}-${Date.now()}`;
  let shared = null,
    firstMs = null,
    split = false;
  try {
    for (const side of unit.order) {
      if (shared && !turnFits(firstMs)) {
        shared.release();
        shared = null;
        split = true;
      }
      shared ??= await sharedTurn(ctx, "blocking case");
      const from = Date.now();
      await blockingSide(ctx, unit, { side, pair, split });
      firstMs ??= Date.now() - from;
    }
  } finally {
    shared?.release();
  }
});
