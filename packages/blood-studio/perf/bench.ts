import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { attachChrome, findChrome, launchChrome, type Browser } from "./cdp";
import { checkLimits } from "./limits";
import { METRIC_DEFS, metricDef } from "./metrics";
import {
  acquireGpuRenderLock,
  cpuBusyPct,
  format,
  freeMb,
  git,
  printSummary,
  record,
  ROOT,
  sleep,
  writeJson,
  type RunFile,
} from "./report";
import { benchmarkIndex } from "./page";
import { screenCommand, SCREEN_HELP } from "./screen/screen";
import { runSession, type Profile } from "./session";
import { compareSamples } from "./stats";
import type { Target } from "./targets/types";

const HERE = import.meta.dir;
const CALIBRATION = join(HERE, "calibration.json");

const HELP = `Browser benchmark over the DevTools protocol, and a screen-based one for any Windows app.

  bun packages/blood-studio/perf/bench.ts run [options]
  bun packages/blood-studio/perf/bench.ts compare <baseline.json> <candidate.json> [--min-effect 5] [--min-sessions 5] [--all]
  bun packages/blood-studio/perf/bench.ts limits <results.json>...   every budget of the app against its median; 1 when one is missed or was not measured
  bun packages/blood-studio/perf/bench.ts calibrate [--target-index 1000] [--attach <endpoint>] [--wait-quiet 300]

run options
  --target a,b         targets/<name>.ts (default blood). Several targets alternate inside each round (A/B).
  --profile pc,pixel6  default both
  --runs 11            measured sessions per target and profile
  --warmup 1           sessions thrown away first
  --out <dir>          default perf/runs/<timestamp>. Reusing a dir resumes what is missing.
  --url <url>          measure another address with the same target
  --load-only          load, bytes, memory and idle only (no scenarios, no scroll)
  --headed             visible window (default headless=new; the frame clock is reported as env.vsyncMs)
  --attach <endpoint>  DevTools endpoint of a real device, e.g. http://127.0.0.1:9222 after
                       adb forward tcp:9222 localabstract:chrome_devtools_remote. No emulation.
  --cpu-rate <n>       override the calibrated CPU slowdown of pixel6
  --net <rtt,down,up>  ms, Mbit/s, Mbit/s for pixel6 (default 20,100,50); "none" turns it off
  --max-cpu 50         a session that starts above this system CPU % is flagged noisy
  --min-free-mb 900    same for free RAM; below 500 MB the run waits
  --wait-quiet 0       seconds to wait (holding the GPU lock) for a quiet machine before each session
  --strict             never record a noisy session; give up when --max-minutes is over.
                       pixel6 then also needs a calibration taken on a quiet machine
  --session-timeout 300  seconds, hard limit per session
  --max-minutes 90     hard limit for the whole run (finished sessions are already on disk)
  --lock-minutes 5     release the repo's shared GPU render lock before exceeding this, then queue again
                       (LIVE_NO_GPU_LOCK=1 skips the lock)
  --chrome <path>

${SCREEN_HELP}`;

async function buildInfo(target: Target) {
  const served = await fetch(target.url, { signal: AbortSignal.timeout(10_000) })
    .then(async (r) => ({ status: r.status, encoding: r.headers.get("content-encoding"), body: await r.text() }))
    .catch((err) => {
      throw new Error(`${target.url} does not answer (${err.message}); serve the build first`);
    });
  if (served.status !== 200) throw new Error(`${target.url} answered ${served.status}`);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
  const info: Record<string, unknown> = {
    url: target.url,
    servedIndexSha: sha(served.body),
    contentEncoding: served.encoding ?? "none",
  };
  if (target.distDir) {
    const dir = join(ROOT, target.distDir);
    const index = join(dir, "index.html");
    const assets = [...served.body.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]);
    info.distDir = target.distDir;
    info.distMatchesServed = existsSync(index) && sha(readFileSync(index, "utf8")) === info.servedIndexSha;
    info.distFiles = ["index.html", ...assets]
      .filter((file) => existsSync(join(dir, file)))
      .map((file) => {
        const stat = statSync(join(dir, file));
        return { file, bytes: stat.size, modified: stat.mtime.toISOString() };
      });
  }
  return info;
}

interface Calibration {
  targetIndex: number;
  rate: number;
  hostIndex: number;
  throttledIndex: number;
  cpuBusyPct: number;
  date: string;
  chrome: string;
}

async function benchIndexAt(browser: Browser, rates: number[]) {
  const { cdp } = browser;
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.bringToFront", {}, sessionId);
  const at = async (rate: number) => {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate }, sessionId);
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await cdp.send(
        "Runtime.evaluate",
        { expression: `(${benchmarkIndex})(500)`, returnByValue: true },
        sessionId,
      );
      samples.push(res.result.value);
    }
    return Math.max(...samples);
  };
  await at(1);
  const out: number[] = [];
  for (const rate of rates) out.push(await at(rate));
  return { at, out, close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => {}) };
}

async function calibrate(args: {
  targetIndex: number;
  attach?: string;
  chrome?: string;
  maxCpu: number;
  waitQuietMs: number;
}) {
  if (args.attach) {
    const browser = await attachChrome(args.attach);
    try {
      const bench = await benchIndexAt(browser, [1]);
      console.log(`Device BenchmarkIndex: ${bench.out[0]}. For the PC: calibrate --target-index ${bench.out[0]}`);
      await bench.close();
    } finally {
      await browser.close();
    }
    return;
  }
  const lock = await acquireGpuRenderLock({ film: "blood-bench", what: "calibrate", timeoutMs: 600_000 });
  const quietBy = Date.now() + args.waitQuietMs;
  let busy = await cpuBusyPct();
  while (busy > args.maxCpu && Date.now() < quietBy) {
    await sleep(3000);
    lock.touch?.();
    busy = await cpuBusyPct();
  }
  if (busy > args.maxCpu) console.log(`WARNING: calibrating on a busy machine (cpu ${busy}%); recalibrate when it is idle.`);
  const browser = await launchChrome({ chrome: findChrome(args.chrome), headed: false, width: 800, height: 600 });
  const hardStop = setTimeout(() => process.exit(2), 180_000);
  try {
    const bench = await benchIndexAt(browser, [1]);
    const hostIndex = bench.out[0];
    let rate = 1;
    let measured = hostIndex;
    if (hostIndex > args.targetIndex) {
      let low = 1;
      let high = (hostIndex / args.targetIndex) * 2;
      for (let i = 0; i < 7; i++) {
        rate = Math.round(((low + high) / 2) * 100) / 100;
        measured = await bench.at(rate);
        console.log(`  rate ${rate} -> ${measured}`);
        if (Math.abs(measured - args.targetIndex) / args.targetIndex < 0.03) break;
        if (measured > args.targetIndex) low = rate;
        else high = rate;
      }
    }
    const version = await browser.cdp.send("Browser.getVersion");
    const result: Calibration = {
      targetIndex: args.targetIndex,
      rate,
      hostIndex,
      throttledIndex: measured,
      cpuBusyPct: busy,
      date: new Date().toISOString(),
      chrome: version.product,
    };
    writeJson(CALIBRATION, result);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    clearTimeout(hardStop);
    await browser.close();
    lock.release();
  }
}

async function run(values: Record<string, any>) {
  const num = (name: string, fallback: number) => (values[name] === undefined ? fallback : Number(values[name]));
  const runs = num("runs", 11);
  const warmup = num("warmup", 1);
  const maxCpu = num("max-cpu", 50);
  const minFree = num("min-free-mb", 900);
  const waitQuiet = num("wait-quiet", 0) * 1000;
  const sessionTimeout = num("session-timeout", 300) * 1000;
  const deadline = Date.now() + num("max-minutes", 90) * 60_000;
  const attach: string | undefined = values.attach;
  const headed = Boolean(values.headed);
  const loadOnly = Boolean(values["load-only"]);
  const chrome = attach ? "" : findChrome(values.chrome);
  const outDir = resolve(values.out ?? join(HERE, "runs", new Date().toISOString().replace(/[:.]/g, "-")));
  mkdirSync(outDir, { recursive: true });

  const targets: Target[] = [];
  for (const name of String(values.target ?? "blood").split(",")) {
    const target: Target = (await import(`./targets/${name}.ts`)).default;
    targets.push(values.url ? { ...target, url: values.url, distDir: undefined } : target);
  }

  const calibration: Calibration | null = existsSync(CALIBRATION)
    ? JSON.parse(readFileSync(CALIBRATION, "utf8"))
    : null;
  const network = values.net === "none" ? null : String(values.net ?? "20,100,50").split(",").map(Number);
  const profileById = (id: string): Profile => {
    if (id === "pc") {
      return { id, width: 1920, height: 1080, dpr: 1, mobile: false, cpuRate: 1, network: null };
    }
    if (id !== "pixel6") throw new Error(`unknown profile ${id}`);
    const rate = values["cpu-rate"] ? Number(values["cpu-rate"]) : calibration?.rate;
    if (!rate) throw new Error("pixel6 needs `bench.ts calibrate` first, or --cpu-rate");
    if (values.strict && !values["cpu-rate"] && calibration!.cpuBusyPct > maxCpu) {
      throw new Error(
        `calibration.json was taken at ${calibration!.cpuBusyPct}% CPU; run \`bench.ts calibrate\` on the quiet machine first`,
      );
    }
    return {
      id,
      width: 412,
      height: 915,
      dpr: 2.625,
      mobile: true,
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
      cpuRate: rate,
      network: network && { rttMs: network[0], downMbps: network[1], upMbps: network[2] },
    };
  };
  const profileIds = attach ? ["device"] : String(values.profile ?? "pc,pixel6").split(",");
  const runId = `${Date.now().toString(36)}-${process.pid}`;

  const cells: { target: Target; profile: Profile | null; path: string; file: RunFile }[] = [];
  for (const id of profileIds) {
    const profile = attach ? null : profileById(id);
    for (const target of targets) {
      const path = join(outDir, `${target.id}.${id}.json`);
      const config = {
        target: target.id,
        profile: profile ?? "real device, no emulation",
        ...(profile?.id === "pixel6" ? { calibration } : {}),
        headed,
        loadOnly,
      };
      const previous: RunFile | null = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
      if (previous && JSON.stringify(previous.meta.config) !== JSON.stringify(config)) {
        throw new Error(`${path} was recorded with another configuration; use a new --out`);
      }
      const meta = previous?.meta ?? {
        runId,
        createdAt: new Date().toISOString(),
        config,
        build: await buildInfo(target),
        commit: git("rev-parse", "HEAD"),
        dirty: git("status", "--porcelain", "--", "packages/camera-lab", "packages/film-props", "packages/film-stage")
          .split("\n")
          .filter(Boolean),
        host: { cpu: cpus()[0].model, threads: cpus().length, ramGB: Math.round(totalmem() / 1e9) },
        runs,
        warmup,
        limits: { maxCpu, minFree },
        caveat:
          profile?.id === "pixel6"
            ? "Emulation, not a Pixel 6: PC GPU and frame clock (env.vsyncMs, the phone is 90 Hz), CPU slowdown on the renderer main thread only, network shaped by DevTools, scroll driven by wheel not touch."
            : profile
              ? "Headless unless config.headed; env.vsyncMs is the frame clock that was in effect."
              : "Real device over remote debugging; the profile is not fresh, cache and storage are cleared instead.",
      };
      cells.push({
        target,
        profile,
        path,
        file: { meta, sessions: previous?.sessions ?? [], summary: previous?.summary ?? {}, definitions: {} },
      });
    }
  }

  const lockMs = num("lock-minutes", 5) * 60_000;
  let lock: Awaited<ReturnType<typeof acquireGpuRenderLock>> | undefined;
  let lockedAt = 0;
  let lastSessionMs = 0;
  const unlock = () => {
    lock?.release();
    lock = undefined;
  };
  let stopped = "";
  rounds: for (let round = -warmup; round < runs; round++) {
    const order = round % 2 === 0 ? cells : [...cells].reverse();
    for (const cell of order) {
      const label = `${cell.target.id}/${cell.profile?.id ?? "device"} ${round < 0 ? "warmup" : `${round + 1}/${runs}`}`;
      if (cell.file.sessions.some((s) => s.round === round)) continue;
      if (round < 0 && cell.file.sessions.length) continue;
      while (true) {
        if (lock && Date.now() - lockedAt + lastSessionMs > lockMs) unlock();
        if (!lock && Date.now() < deadline) {
          console.log(`${label}: waiting for the GPU lock`);
          lock = await acquireGpuRenderLock({
            film: "blood-bench",
            what: label,
            timeoutMs: deadline - Date.now(),
            log: () => {},
          }).catch((err) => console.log(`${label}: ${err.message.split(";")[0]}`));
          lockedAt = Date.now();
        }
        if (!lock || Date.now() >= deadline) {
          stopped = `--max-minutes reached before ${label}; rerun with the same --out to finish`;
          break rounds;
        }
        lock.touch?.();
        let noisy = true;
        let busy = 100;
        let free = 0;
        const quietBy = Date.now() + waitQuiet;
        while (true) {
          busy = await cpuBusyPct();
          free = freeMb();
          noisy = busy > maxCpu || free < minFree;
          if (!noisy || (Date.now() > quietBy && free >= 500)) break;
          if (Date.now() > deadline) break;
          await sleep(3000);
        }
        if ((noisy && values.strict) || free < 500) {
          unlock();
          console.log(`${label}: machine busy (cpu ${busy}%, free ${free} MB), waiting`);
          await sleep(15_000);
          continue;
        }

        let browser: Browser | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Date.now();
        try {
          browser = attach
            ? await attachChrome(attach)
            : await launchChrome({
                chrome,
                headed,
                width: Math.max(cell.profile!.width, 500),
                height: cell.profile!.height,
              });
          const result = await Promise.race([
            runSession({
              browser,
              target: cell.target,
              profile: cell.profile,
              loadOnly,
              attached: Boolean(attach),
            }),
            new Promise<never>((_, fail) => {
              timer = setTimeout(() => fail(new Error("session timeout")), sessionTimeout);
            }),
          ]);
          const info = await browser.cdp.send("SystemInfo.getInfo").catch(() => null);
          cell.file.meta.gpu ??= info && {
            devices: info.gpu.devices.map((d: any) => d.deviceString),
            renderer: info.gpu.auxAttributes.glRenderer,
            webgl: info.gpu.featureStatus.webgl,
            webgpu: info.gpu.featureStatus.webgpu,
            webgpuAdapter: result.raw.webgpu,
          };
          cell.file.meta.chrome ??= (await browser.cdp.send("Browser.getVersion")).product;
          result.metrics["env.cpuBusyPct"] = busy;
          result.metrics["env.freeMB"] = free;
          const summaryLine = `load ${format(result.metrics["load.cold.usableMs"] ?? NaN)} ms, cpu ${busy}%, free ${free} MB, ${Math.round((Date.now() - started) / 1000)} s${noisy ? ", NOISY" : ""}`;
          console.log(`${label}: ${summaryLine}${result.errors.length ? `, ${result.errors.length} errors: ${result.errors[0]}` : ""}`);
          if (round >= 0) {
            record(cell.path, cell.file, { ...result, round, noisy, at: new Date().toISOString() });
          }
        } catch (err) {
          console.log(`${label}: FAILED ${(err as Error).message}`);
        } finally {
          clearTimeout(timer);
          await browser?.close();
          lastSessionMs = Date.now() - started;
        }
        break;
      }
    }
  }
  unlock();
  for (const cell of cells) printSummary(cell.file, `${cell.target.id}/${cell.profile?.id ?? "device"}`);
  console.log(`\nResults in ${outDir}`);
  if (stopped) {
    console.log(stopped);
    process.exitCode = 1;
  }
}

function compare(paths: string[], minEffect: number, minSessions: number, all: boolean) {
  const [base, cand]: RunFile[] = paths.map((p) => JSON.parse(readFileSync(p, "utf8")));
  const profileOf = (f: RunFile) => JSON.stringify([f.meta.config.profile, f.meta.config.headed]);
  if (profileOf(base) !== profileOf(cand)) {
    console.log("WARNING: the two files were recorded under different profiles or calibration.");
  }
  for (const [name, file] of [["baseline", base], ["candidate", cand]] as const) {
    const noisy = file.sessions.filter((s) => s.noisy).length;
    if (noisy) console.log(`WARNING: ${noisy}/${file.sessions.length} ${name} sessions ran on a busy machine.`);
  }
  const paired = base.meta.runId === cand.meta.runId;
  console.log(
    `${paired ? "Paired by round (interleaved run)" : "Unpaired (separate runs: drift between them is not cancelled)"}; 95% bootstrap over sessions; a verdict needs ${minSessions} sessions on each side, the interval to exclude 0 and a change of at least ${minEffect}%.`,
  );
  console.log("metric".padEnd(44) + "baseline -> candidate | diff [95% CI] | times better [95% CI] | verdict");
  const counts = { better: 0, worse: 0, same: 0, few: 0 };
  for (const id of Object.keys(base.summary)) {
    const def = metricDef(id);
    if (def.better === "info") continue;
    const rounds = base.sessions
      .filter((s) => id in s.metrics)
      .flatMap((s) => {
        const other = paired ? cand.sessions.find((c) => c.round === s.round) : undefined;
        return paired ? (other && id in other.metrics ? [[s.metrics[id], other.metrics[id]]] : []) : [];
      });
    const a = paired ? rounds.map((r) => r[0]) : base.sessions.flatMap((s) => (id in s.metrics ? [s.metrics[id]] : []));
    const b = paired ? rounds.map((r) => r[1]) : cand.sessions.flatMap((s) => (id in s.metrics ? [s.metrics[id]] : []));
    if (!a.length || !b.length) {
      console.log(`${id.padEnd(44)}missing on one side (${a.length} vs ${b.length} sessions)`);
      continue;
    }
    const c = compareSamples(a, b, def.better === "higher", paired);
    const gain = def.better === "higher" ? c.diff : -c.diff;
    const real =
      (c.diffCi[0] > 0 || c.diffCi[1] < 0) && Math.abs(c.diff) >= (minEffect / 100) * Math.abs(c.baseline);
    const few = Math.min(a.length, b.length) < minSessions;
    const verdict = few ? "few" : !real ? "same" : gain > 0 ? "better" : "worse";
    counts[verdict]++;
    if (verdict === "same" && !all) continue;
    const ratio =
      c.ratio === null
        ? "n/a"
        : `${c.ratio.toFixed(2)}x${c.ratioCi ? ` [${c.ratioCi[0].toFixed(2)} .. ${c.ratioCi[1].toFixed(2)}]` : ""}`;
    console.log(
      `${id.padEnd(44)}${format(c.baseline)} -> ${format(c.candidate)} ${def.unit} | ${format(c.diff)} [${format(c.diffCi[0])} .. ${format(c.diffCi[1])}] | ${ratio} | ${few ? `n=${a.length}/${b.length}, no verdict` : verdict}`,
    );
  }
  console.log(`${counts.better} better, ${counts.worse} worse, ${counts.same} within noise, ${counts.few} with too few sessions${all ? "" : " (--all lists those within noise)"}`);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ...Object.fromEntries(
      ["lock-minutes", "target", "profile", "runs", "warmup", "out", "url", "attach", "cpu-rate", "net", "min-sessions", "exe", "min-idle", "wait", "max-cpu", "min-free-mb", "wait-quiet", "session-timeout", "max-minutes", "chrome", "target-index", "min-effect"].map(
        (name) => [name, { type: "string" as const }],
      ),
    ),
    ...Object.fromEntries(["headed", "load-only", "strict", "all", "help"].map((name) => [name, { type: "boolean" as const }])),
  },
});
const options = values as Record<string, any>;
const [command, ...rest] = positionals;

if (options.help || !command) console.log(`${HELP}\n\nMetrics\n${METRIC_DEFS.map((d) => `  ${d.match.source} [${d.unit}]: ${d.text}`).join("\n")}`);
else if (command === "run") await run(options);
else if (command === "compare") compare(rest, Number(options["min-effect"] ?? 5), Number(options["min-sessions"] ?? 5), Boolean(options.all));
else if (command === "limits") {
  if (!checkLimits(rest.map((path) => JSON.parse(readFileSync(path, "utf8"))))) process.exitCode = 1;
} else if (command === "calibrate") {
  await calibrate({
    targetIndex: Number(options["target-index"] ?? 1000),
    attach: options.attach,
    chrome: options.chrome,
    maxCpu: Number(options["max-cpu"] ?? 50),
    waitQuietMs: Number(options["wait-quiet"] ?? 300) * 1000,
  });
} else if (command === "screen") await screenCommand(rest, options);
else throw new Error(`unknown command ${command}`);
process.exit(process.exitCode ?? 0);
