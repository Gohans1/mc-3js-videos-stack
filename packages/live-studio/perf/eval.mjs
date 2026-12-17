import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { attachChildToKillOnExit, killProcessTree } from "../src/kill-process.mjs";
import { openFilm } from "../src/film.mjs";
import { buildPage } from "../src/page.mjs";
import { launchBrowser } from "./cdp.mjs";
import { prepareFixture, STUDIO_ROOT, WORKTREE_ROOT } from "./fixture.mjs";
import { compareMetrics, summarize } from "./stats.mjs";

const PERF_DIR = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(PERF_DIR, "baseline.json");
const RUNS_DIR = join(PERF_DIR, "runs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    scope: "all",
    runs: 3,
    apiRuns: 15,
    saveBaseline: false,
    comparePath: BASELINE_PATH,
    outPath: null,
    resetFixture: false,
    skipOfflineRender: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--scope") opts.scope = argv[++i] ?? "all";
    else if (a === "--runs") opts.runs = Math.max(1, Number(argv[++i] ?? 3));
    else if (a === "--api-runs") opts.apiRuns = Math.max(3, Number(argv[++i] ?? 15));
    else if (a === "--save-baseline") opts.saveBaseline = true;
    else if (a === "--compare") opts.comparePath = resolve(argv[++i]);
    else if (a === "--out") opts.outPath = resolve(argv[++i]);
    else if (a === "--reset-fixture") opts.resetFixture = true;
    else if (a === "--skip-offline-render") opts.skipOfflineRender = true;
    else if (a === "--quick") {
      opts.runs = 1;
      opts.apiRuns = 5;
    } else if (a === "--help" || a === "-h") {
      console.log(`Usage: bun packages/live-studio/perf/eval.mjs [options]
  --scope all|server|ui|stage|audio   Run full suite or one domain (default: all)
  --runs N                            Cold/warm browser & boot iterations (default: 3)
  --api-runs N                        Warm API benchmark iterations (default: 15)
  --quick                             Fast iteration preset (--runs 1 --api-runs 5)
  --save-baseline                     Write baseline.json (only for baseline capture)
  --compare <path>                    Compare against baseline JSON (default: perf/baseline.json)
  --out <path>                        Write full JSON results to file
  --reset-fixture                     Clear mutable fixture state before running
  --skip-offline-render               Skip headless render.mjs clip benchmark`);
      process.exit(0);
    }
  }
  return opts;
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function httpRequestRaw(url, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolveRes, rejectRes) => {
    const t0 = performance.now();
    const u = new URL(url);
    const reqHeaders = {
      "Accept-Encoding": "br, gzip",
      ...headers,
    };
    if (body !== null && !reqHeaders["Content-Length"]) {
      reqHeaders["Content-Length"] = String(Buffer.byteLength(body));
    }
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: reqHeaders,
      },
      (res) => {
        let wireBytes = 0;
        const chunks = [];
        res.on("data", (chunk) => {
          wireBytes += chunk.length;
          chunks.push(chunk);
        });
        res.on("end", () => {
          const ms = performance.now() - t0;
          resolveRes({
            status: res.statusCode ?? 0,
            ms,
            wireBytes,
            encoding: res.headers["content-encoding"] ?? "identity",
            etag: res.headers.etag ?? null,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on("error", rejectRes);
    req.setTimeout(30_000, () => {
      req.destroy(new Error(`HTTP timeout: ${url}`));
    });
    if (body !== null) req.write(body);
    req.end();
  });
}

const httpGetRaw = (url, headers = {}) => httpRequestRaw(url, { method: "GET", headers });

async function waitForHttpReady(url, { timeoutMs = 90_000, accept = (r) => r.status === 200 } = {}) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const res = await httpGetRaw(url);
      if (accept(res)) return res;
    } catch {}
    await sleep(40);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const activeChildren = new Set();
const killTrackedChild = (child) => {
  activeChildren.delete(child);
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (child.pid) killProcessTree(child.pid, () => child.kill());
  else {
    try {
      child.kill();
    } catch {}
  }
};
const cleanupActiveChildren = () => {
  for (const child of activeChildren) killTrackedChild(child);
};
const onSigInt = () => {
  process.off("SIGINT", onSigInt);
  cleanupActiveChildren();
  if (process.listenerCount("SIGINT") === 0) process.exit(130);
};
const onSigTerm = () => {
  process.off("SIGTERM", onSigTerm);
  cleanupActiveChildren();
  if (process.listenerCount("SIGTERM") === 0) process.exit(143);
};
let cleanupInstalled = false;
const ensureCleanupHandlers = () => {
  if (cleanupInstalled) return;
  cleanupInstalled = true;
  process.on("exit", cleanupActiveChildren);
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);
};

export function runManagedChild(cmd, args, { cwd, env, timeoutMs = 180_000 } = {}) {
  ensureCleanupHandlers();
  return new Promise((resolveOut, rejectOut) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    if (child.pid) attachChildToKillOnExit(child.pid);
    activeChildren.add(child);
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (err, out) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeChildren.delete(child);
      if (err) rejectOut(err);
      else resolveOut(out);
    };
    const timer = setTimeout(() => {
      killTrackedChild(child);
      const detail = stderr.trim().slice(-500);
      finish(new Error(`${cmd} timed out after ${timeoutMs}ms${detail ? `: ${detail}` : ""}`));
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code, signal) => {
      if (code === 0) finish(null, stdout);
      else {
        const detail = stderr.trim().slice(-500);
        finish(new Error(`${cmd} exited ${code ?? signal}${detail ? `: ${detail}` : ""}`));
      }
    });
  });
}

async function startServer(scriptRel, port, fixture, extraArgs = []) {
  ensureCleanupHandlers();
  const scriptPath = join(STUDIO_ROOT, scriptRel);
  const t0 = performance.now();
  const proc = spawn(process.execPath, [scriptPath, String(port), ...extraArgs], {
    cwd: fixture.projectDir,
    env: fixture.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (proc.pid) attachChildToKillOnExit(proc.pid);
  activeChildren.add(proc);
  proc.once("exit", () => activeChildren.delete(proc));
  let logs = "";
  proc.stdout.on("data", (d) => {
    logs += d.toString();
  });
  proc.stderr.on("data", (d) => {
    logs += d.toString();
  });

  const url = `http://127.0.0.1:${port}`;
  try {
    await waitForHttpReady(`${url}/`, {
      timeoutMs: 120_000,
      accept: (r) => r.status === 200 && !r.body.toString("utf8").includes('http-equiv="refresh"'),
    });
  } catch (err) {
    killTrackedChild(proc);
    throw new Error(`Server ${scriptRel} failed to boot: ${err.message}\n${logs}`);
  }
  const bootMs = performance.now() - t0;
  return {
    port,
    url,
    bootMs,
    stop: async () => {
      killTrackedChild(proc);
      await sleep(150);
    },
  };
}

function measureBundleStats(projectDir) {
  const pageDir = join(projectDir, "node_modules", ".vite", "live-studio-page");
  const assetsDir = join(pageDir, "_studio");
  const htmlPath = join(pageDir, "index.html");
  if (!existsSync(assetsDir) || !existsSync(htmlPath)) {
    return null;
  }
  const html = readFileSync(htmlPath, "utf8");
  let jsRaw = 0,
    jsGzip = 0,
    cssRaw = 0,
    cssGzip = 0,
    chunkCount = 0;
  let initialRaw = 0,
    initialGzip = 0;

  for (const name of readdirSync(assetsDir)) {
    if (/\.(br|gz|map)$/i.test(name)) continue;
    const full = join(assetsDir, name);
    if (!statSync(full).isFile()) continue;
    const buf = readFileSync(full);
    const gz = gzipSync(buf, { level: 6 }).byteLength;
    if (/\.(js|mjs)$/i.test(name)) {
      jsRaw += buf.byteLength;
      jsGzip += gz;
      chunkCount++;
      if (html.includes(name)) {
        initialRaw += buf.byteLength;
        initialGzip += gz;
      }
    } else if (/\.css$/i.test(name)) {
      cssRaw += buf.byteLength;
      cssGzip += gz;
      if (html.includes(name)) {
        initialRaw += buf.byteLength;
        initialGzip += gz;
      }
    }
  }
  return {
    chunkCount,
    totalRawKB: +((jsRaw + cssRaw) / 1024).toFixed(2),
    totalGzipKB: +((jsGzip + cssGzip) / 1024).toFixed(2),
    jsRawKB: +(jsRaw / 1024).toFixed(2),
    jsGzipKB: +(jsGzip / 1024).toFixed(2),
    cssRawKB: +(cssRaw / 1024).toFixed(2),
    cssGzipKB: +(cssGzip / 1024).toFixed(2),
    initialRawKB: +(initialRaw / 1024).toFixed(2),
    initialGzipKB: +(initialGzip / 1024).toFixed(2),
  };
}

async function runServerSuite(fixture, opts) {
  const pageDir = join(fixture.projectDir, "node_modules", ".vite", "live-studio-page");

  const viteColdSamples = [];
  const viteWarmSamples = [];
  let bundleStats = null;
  const origEnv = { LIVE_PROJECT: process.env.LIVE_PROJECT, MC_VAULT_ROOT: process.env.MC_VAULT_ROOT };
  process.env.LIVE_PROJECT = fixture.projectDir;
  process.env.MC_VAULT_ROOT = fixture.vaultRoot;
  try {
    const film = openFilm(fixture.projectDir, { send: () => {}, activity: { add() {} } });
    for (let i = 0; i < opts.runs; i++) {
      rmSync(pageDir, { recursive: true, force: true });
      const tCold = performance.now();
      const pageCold = await buildPage(film, { watch: false });
      viteColdSamples.push(performance.now() - tCold);
      await pageCold.close();

      const tWarm = performance.now();
      const pageWarm = await buildPage(film, { watch: false });
      viteWarmSamples.push(performance.now() - tWarm);
      await pageWarm.close();
      bundleStats = measureBundleStats(fixture.projectDir);
    }
  } finally {
    if (origEnv.LIVE_PROJECT === undefined) delete process.env.LIVE_PROJECT;
    else process.env.LIVE_PROJECT = origEnv.LIVE_PROJECT;
    if (origEnv.MC_VAULT_ROOT === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = origEnv.MC_VAULT_ROOT;
  }

  const liveBootFreshSamples = [];
  const liveBootCachedSamples = [];
  const liteBootSamples = [];
  for (let i = 0; i < opts.runs; i++) {
    rmSync(pageDir, { recursive: true, force: true });
    const p1 = await getFreePort();
    const s1 = await startServer("src/live.mjs", p1, fixture);
    liveBootFreshSamples.push(s1.bootMs);
    await s1.stop();

    const p2 = await getFreePort();
    const s2 = await startServer("src/live.mjs", p2, fixture);
    liveBootCachedSamples.push(s2.bootMs);
    await s2.stop();

    const p3 = await getFreePort();
    const s3 = await startServer("src/lite.mjs", p3, fixture);
    liteBootSamples.push(s3.bootMs);
    await s3.stop();
  }

  const liveEndpoints = [
    "/api/film.json",
    "/api/notes",
    "/api/sound?used=1",
    "/api/sound?library=1",
    "/api/sound-kit",
    "/api/voice",
    "/api/voice/library",
    "/api/cam",
    "/api/shots",
    "/api/text",
    "/api/timing",
    "/api/keys",
    "/api/cli/catalog",
    "/api/openfilm",
    "/api/favorites",
  ];
  const liteEndpoints = ["/api/film.json", "/api/notes", "/api/compare-videos"];

  const apiResults = { live: {}, lite: {} };
  let liveSrv = null;
  let liteSrv = null;
  try {
    const livePort = await getFreePort();
    liveSrv = await startServer("src/live.mjs", livePort, fixture);
    const litePort = await getFreePort();
    liteSrv = await startServer("src/lite.mjs", litePort, fixture);
    for (let w = 0; w < 20; w++) {
      const meta = await httpGetRaw(`${liveSrv.url}/api/voice/library?meta=1`);
      if (meta.status === 200 && meta.body.toString("utf8").includes('"ready"')) break;
      await sleep(100);
    }

    for (const ep of liveEndpoints) {
      const cold = await httpGetRaw(`${liveSrv.url}${ep}`);
      const warmTimes = [];
      let wireBytes = cold.wireBytes;
      let status = cold.status;
      let encoding = cold.encoding;
      let notModifiedCount = 0;
      for (let i = 0; i < opts.apiRuns; i++) {
        const hdrs = cold.etag ? { "If-None-Match": cold.etag } : {};
        const r = await httpGetRaw(`${liveSrv.url}${ep}`, hdrs);
        warmTimes.push(r.ms);
        if (r.status === 304) notModifiedCount++;
      }
      apiResults.live[ep] = {
        status,
        encoding,
        wireKB: +(wireBytes / 1024).toFixed(2),
        coldMs: +cold.ms.toFixed(3),
        warmMs: summarize(warmTimes),
        etag304Rate: +(notModifiedCount / opts.apiRuns).toFixed(2),
      };
    }

    try {
      const kitRes = await httpGetRaw(`${liveSrv.url}/api/sound-kit`, { "Accept-Encoding": "identity" });
      const kitJson = JSON.parse(kitRes.body.toString("utf8"));
      const sampleNames = (kitJson?.items ?? [])
        .map((x) => x?.id || x?.name)
        .filter((x) => typeof x === "string")
        .slice(0, 12);
      if (sampleNames.length) {
        const payload = JSON.stringify({ names: sampleNames });
        const coldPeaks = await httpRequestRaw(`${liveSrv.url}/api/sfx/peaks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        });
        const warmPeaks = [];
        for (let i = 0; i < opts.apiRuns; i++) {
          const r = await httpRequestRaw(`${liveSrv.url}/api/sfx/peaks`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: payload,
          });
          warmPeaks.push(r.ms);
        }
        apiResults.live["POST /api/sfx/peaks"] = {
          status: coldPeaks.status,
          encoding: coldPeaks.encoding,
          wireKB: +(coldPeaks.wireBytes / 1024).toFixed(2),
          coldMs: +coldPeaks.ms.toFixed(3),
          warmMs: summarize(warmPeaks),
          etag304Rate: 0,
        };
      }
    } catch {}

    for (const ep of liteEndpoints) {
      const cold = await httpGetRaw(`${liteSrv.url}${ep}`);
      const warmTimes = [];
      let notModifiedCount = 0;
      for (let i = 0; i < opts.apiRuns; i++) {
        const hdrs = cold.etag ? { "If-None-Match": cold.etag } : {};
        const r = await httpGetRaw(`${liteSrv.url}${ep}`, hdrs);
        warmTimes.push(r.ms);
        if (r.status === 304) notModifiedCount++;
      }
      apiResults.lite[ep] = {
        status: cold.status,
        encoding: cold.encoding,
        wireKB: +(cold.wireBytes / 1024).toFixed(2),
        coldMs: +cold.ms.toFixed(3),
        warmMs: summarize(warmTimes),
        etag304Rate: +(notModifiedCount / opts.apiRuns).toFixed(2),
      };
    }

    const liveWireSamples = [];
    const liveAppAndApiWireSamples = [];
    const liveReqSamples = [];
    const liteWireSamples = [];
    const liteAppAndApiWireSamples = [];
    const liteReqSamples = [];
    let lastLiveNet = null;
    let lastLiteNet = null;

    for (let i = 0; i < opts.runs; i++) {
      const br = await launchBrowser(fixture.chromePath);
      try {
        await br.send("Network.setCacheDisabled", { cacheDisabled: true });
        br.resetNetwork();
        await br.send("Page.navigate", { url: `${liveSrv.url}/` });
        await waitForCondition(br, "Boolean(window.__live && document.querySelector('canvas[aria-label*=\"Time ruler\"]'))", 60_000);
        await sleep(300);
        lastLiveNet = br.summarizeNetwork();
        liveWireSamples.push(lastLiveNet.wireKB);
        liveAppAndApiWireSamples.push(lastLiveNet.appAndApiWireKB);
        liveReqSamples.push(lastLiveNet.requestCount);

        br.resetNetwork();
        await br.send("Page.navigate", { url: `${liteSrv.url}/` });
        await waitForCondition(br, "Boolean(document.querySelector('button[aria-label=\"Play\"]'))", 30_000);
        await sleep(300);
        lastLiteNet = br.summarizeNetwork();
        liteWireSamples.push(lastLiteNet.wireKB);
        liteAppAndApiWireSamples.push(lastLiteNet.appAndApiWireKB);
        liteReqSamples.push(lastLiteNet.requestCount);
      } finally {
        await br.close();
      }
    }

    return {
      boot: {
        liveFreshMs: summarize(liveBootFreshSamples),
        liveCachedMs: summarize(liveBootCachedSamples),
        liteMs: summarize(liteBootSamples),
      },
      build: {
        viteColdMs: summarize(viteColdSamples),
        viteWarmMs: summarize(viteWarmSamples),
        bundle: bundleStats,
      },
      initialLoad: {
        live: {
          wireKB: summarize(liveWireSamples),
          appAndApiWireKB: summarize(liveAppAndApiWireSamples),
          requests: summarize(liveReqSamples),
          breakdown: lastLiveNet,
        },
        lite: {
          wireKB: summarize(liteWireSamples),
          appAndApiWireKB: summarize(liteAppAndApiWireSamples),
          requests: summarize(liteReqSamples),
          breakdown: lastLiteNet,
        },
      },
      api: apiResults,
    };
  } finally {
    await liveSrv?.stop();
    await liteSrv?.stop();
  }
}

async function waitForCondition(br, expr, timeoutMs = 45_000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const ok = await br.evaluate(`Boolean(${expr})`);
      if (ok) return true;
    } catch {}
    await sleep(50);
  }
  throw new Error(`Condition timed out after ${timeoutMs}ms: ${expr}`);
}

async function getElementBox(br, selector) {
  return br.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left, y: r.top, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
}

async function clickTabByText(br, containerSelector, label) {
  const box = await br.evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(containerSelector)});
    if (!root) return null;
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const match = tabs.find((t) => t.textContent?.trim().startsWith(${JSON.stringify(label)}) && !t.hasAttribute('disabled') && t.getAttribute('aria-disabled') !== 'true');
    if (!match) return null;
    match.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = match.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`);
  if (!box) return null;
  await br.evaluate("window.__PERF_OBS__.reset()");
  const m0 = await br.getMetrics();
  const t0 = performance.now();
  await br.clickAt(box.cx, box.cy);
  await br.evaluate("new Promise(r => requestAnimationFrame(() => r()))");
  const ms = performance.now() - t0;
  const m1 = await br.getMetrics();
  const taskMs = Math.max(0, +(((m1.TaskDuration ?? 0) - (m0.TaskDuration ?? 0)) * 1000).toFixed(3));
  const obs = await br.evaluate("window.__PERF_OBS__.snapshot()");
  return { ms, taskMs, ...obs };
}

async function runUiAndStageAndAudioSuites(fixture, opts, wantScopes) {
  let liveSrv = null;
  let liteSrv = null;

  const coldTtiSamples = [];
  const coldTbtSamples = [];
  const coldLongTasksSamples = [];
  const coldMaxLongTaskSamples = [];

  const scrubStepSamples = [];
  const scrubTaskMsPerStepSamples = [];
  const scrubDrawMsSamples = [];
  const scrubRenderedFramesSamples = [];
  const scrubUniqueTimesSamples = [];
  const scrubCommitsSamples = [];
  const scrubTbtSamples = [];
  const scrubDomSamples = [];

  const playbackCommitsSamples = [];
  const playbackTbtSamples = [];
  const playbackFpsSamples = [];
  const playbackDroppedPctSamples = [];
  const playbackDrawMsSamples = [];
  const playbackRenderedFramesSamples = [];

  const tabSwitchAllSamples = [];
  const tabSwitchTaskSamples = [];
  const tabSwitchDetails = {};
  const noteSearchKeySamples = [];
  const noteSearchInpMaxSamples = [];
  const noteSearchTbtSamples = [];

  const heapBeforeSamples = [];
  const heapAfterSamples = [];
  const heapDeltaSamples = [];

  const frameSeekSamples = [];
  const stillCaptureSamples = [];

  const soundOpenSamples = [];
  const soundSearchKeySamples = [];
  const soundSearchInpSamples = [];
  const waveformRenderSamples = [];
  const meterIdleScriptMsSamples = [];
  const meterPlayScriptMsSamples = [];

  const liteColdTtiSamples = [];
  const liteColdTbtSamples = [];
  const liteDomSamples = [];
  const liteFilterTabSamples = [];
  const liteFilterTabTaskSamples = [];
  const liteAllDomSamples = [];
  const liteScrubStepSamples = [];
  const liteScrubTaskMsPerStepSamples = [];

  let webglRenderer = null;
  let consoleErrorCount = 0;

  try {
    const livePort = await getFreePort();
    liveSrv = await startServer("src/live.mjs", livePort, fixture);
    if (wantScopes.ui) {
      const litePort = await getFreePort();
      liteSrv = await startServer("src/lite.mjs", litePort, fixture);
    }
    for (let run = 0; run < opts.runs; run++) {
      const br = await launchBrowser(fixture.chromePath);
      try {
        await br.send("Network.setCacheDisabled", { cacheDisabled: true });
        const navStart = performance.now();
        await br.send("Page.navigate", { url: `${liveSrv.url}/` });
        await waitForCondition(
          br,
          "Boolean(window.__live && document.querySelector('canvas[aria-label*=\"Time ruler\"]'))",
          60_000,
        );
        await br.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
        const coldTti = performance.now() - navStart;
        const coldObs = await br.evaluate("window.__PERF_OBS__.snapshot()");
        consoleErrorCount += coldObs.consoleErrors.length + coldObs.pageErrors.length;

        coldTtiSamples.push(coldTti);
        coldTbtSamples.push(coldObs.tbtMs);
        coldLongTasksSamples.push(coldObs.longTaskCount);
        coldMaxLongTaskSamples.push(coldObs.maxLongTaskMs);

        if (!webglRenderer) {
          webglRenderer = await br.evaluate(`(() => {
            const c = document.querySelector('canvas');
            const gl = c?.getContext('webgl2') || c?.getContext('webgl');
            if (!gl) return 'unknown';
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          })()`);
        }

        const metricsBefore = await br.getMetrics();
        const heapBeforeMB = +((metricsBefore.JSHeapUsedSize ?? 0) / (1024 * 1024)).toFixed(2);
        heapBeforeSamples.push(heapBeforeMB);

        if (wantScopes.ui || wantScopes.stage) {
          const rulerBox = await getElementBox(br, 'canvas[aria-label*="Time ruler"]');
          if (rulerBox) {
            await br.evaluate("window.__PERF_OBS__.reset()");
            const mBeforeScrub = await br.getMetrics();
            const x0 = rulerBox.x + rulerBox.width * 0.1;
            const x1 = rulerBox.x + rulerBox.width * 0.85;
            const stepTimes = await br.dragHorizontal(x0, x1, rulerBox.cy, 60, async () => {
              await br.evaluate("new Promise(r => requestAnimationFrame(() => r()))");
            });
            const scrubObs = await br.evaluate("window.__PERF_OBS__.snapshot()");
            const mAfterScrub = await br.getMetrics();
            const liveDraws = scrubObs.liveDraws ?? [];
            const scrubTaskDelta = Math.max(
              0,
              ((mAfterScrub.TaskDuration ?? 0) - (mBeforeScrub.TaskDuration ?? 0)) * 1000,
            );

            scrubStepSamples.push(...stepTimes);
            scrubTaskMsPerStepSamples.push(+(scrubTaskDelta / 60).toFixed(3));
            scrubDrawMsSamples.push(...liveDraws.map((d) => d.rawMs));
            scrubRenderedFramesSamples.push(liveDraws.length);
            scrubUniqueTimesSamples.push(new Set(liveDraws.map((d) => Number(d.t).toFixed(3))).size);
            scrubCommitsSamples.push(scrubObs.reactCommits);
            scrubTbtSamples.push(scrubObs.tbtMs);
            scrubDomSamples.push(mAfterScrub.Nodes ?? 0);
          }

          if (wantScopes.stage && rulerBox) {
            const fracs = [0.15, 0.35, 0.55, 0.72, 0.88];
            for (const f of fracs) {
              const prevT = await br.evaluate("window.__live?.t ?? -1");
              const t0 = performance.now();
              await br.clickAt(rulerBox.x + rulerBox.width * f, rulerBox.cy);
              await br.evaluate(`new Promise((res) => {
                const start = performance.now();
                const poll = () => {
                  if ((window.__live && Math.abs(window.__live.t - ${prevT}) > 0.01) || performance.now() - start > 3000) {
                    requestAnimationFrame(() => res());
                  } else {
                    requestAnimationFrame(poll);
                  }
                };
                requestAnimationFrame(poll);
              })`);
              frameSeekSamples.push(performance.now() - t0);
            }

            const snapBtn = await getElementBox(br, 'button[aria-label="Take snapshot"]');
            if (snapBtn) {
              const t0 = performance.now();
              await br.clickAt(snapBtn.cx, snapBtn.cy);
              await waitForCondition(
                br,
                "Boolean(document.querySelector('button[aria-label=\"Compare with snapshot\"]'))",
                15_000,
              );
              stillCaptureSamples.push(performance.now() - t0);
            }
          }

          const playBox = await getElementBox(br, 'button[aria-label="Play"]');
          if (playBox) {
            await br.evaluate(`(() => {
              window.__PERF_OBS__.reset();
              window.__PLAY_FRAMES__ = { dts: [], last: performance.now(), running: true };
              const step = (now) => {
                const st = window.__PLAY_FRAMES__;
                if (!st.running) return;
                st.dts.push(now - st.last);
                st.last = now;
                requestAnimationFrame(step);
              };
              requestAnimationFrame(step);
            })()`);
            await br.clickAt(playBox.cx, playBox.cy);
            await sleep(5000);
            const pauseBox = await getElementBox(br, 'button[aria-label="Pause"]');
            if (pauseBox) await br.clickAt(pauseBox.cx, pauseBox.cy);
            const playStats = await br.evaluate(`(() => {
              window.__PLAY_FRAMES__.running = false;
              const obs = window.__PERF_OBS__.snapshot();
              const dts = window.__PLAY_FRAMES__.dts.slice(1);
              const totalMs = dts.reduce((a, b) => a + b, 0);
              const fps = totalMs > 0 ? (dts.length * 1000) / totalMs : 0;
              const dropped = dts.filter((d) => d > 38).length;
              const droppedPct = dts.length ? (dropped / dts.length) * 100 : 0;
              return { obs, fps: +fps.toFixed(2), droppedPct: +droppedPct.toFixed(2) };
            })()`);
            const playDraws = playStats.obs.liveDraws ?? [];
            playbackCommitsSamples.push(playStats.obs.reactCommits);
            playbackTbtSamples.push(playStats.obs.tbtMs);
            playbackFpsSamples.push(playStats.fps);
            playbackDroppedPctSamples.push(playStats.droppedPct);
            playbackDrawMsSamples.push(...playDraws.map((d) => d.rawMs));
            playbackRenderedFramesSamples.push(playDraws.length);
          }
        }

        if (wantScopes.ui) {
          const libTabs = ["Notes", "Audio", "CLI", "Objects", "Film", "Effects", "Notes"];
          for (const t of libTabs) {
            const res = await clickTabByText(br, 'aside[aria-label="Library"]', t);
            if (res) {
              tabSwitchAllSamples.push(res.ms);
              tabSwitchTaskSamples.push(res.taskMs);
              (tabSwitchDetails[`lib.${t}`] ??= []).push(res.ms);
            }
          }
          const detailTabs = ["Camera", "Light", "Speed", "Animation", "Adjust", "Camera"];
          for (const t of detailTabs) {
            const res = await clickTabByText(br, 'aside[aria-label="Details"]', t);
            if (res) {
              tabSwitchAllSamples.push(res.ms);
              tabSwitchTaskSamples.push(res.taskMs);
              (tabSwitchDetails[`details.${t}`] ??= []).push(res.ms);
            }
          }

          await clickTabByText(br, 'aside[aria-label="Library"]', "Notes");
          const searchBox = await getElementBox(br, 'input[name="note-search"]');
          if (searchBox) {
            await br.clickAt(searchBox.cx, searchBox.cy);
            await br.evaluate("window.__PERF_OBS__.reset()");
            const keyTimes = await br.typeChars("camera");
            const searchObs = await br.evaluate("window.__PERF_OBS__.snapshot()");
            noteSearchKeySamples.push(...keyTimes);
            noteSearchInpMaxSamples.push(searchObs.maxEventMs);
            noteSearchTbtSamples.push(searchObs.tbtMs);
            await br.evaluate(`(() => {
              const el = document.querySelector('input[name="note-search"]');
              if (el) {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                setter.call(el, '');
                if (el._valueTracker) el._valueTracker.setValue('__reset__');
                el.dispatchEvent(new Event('input', { bubbles: true }));
              }
            })()`);
          }
        }

        if (wantScopes.audio) {
          await waitForCondition(
            br,
            "Boolean([...document.querySelectorAll('aside[aria-label=\"Library\"] [role=\"tab\"]')].find((t) => t.textContent?.trim().startsWith('Audio') && !t.hasAttribute('disabled') && t.getAttribute('aria-disabled') !== 'true'))",
            20_000,
          );
          await br.evaluate("window.__PERF_OBS__.reset()");
          const tOpen = performance.now();
          const audioTabRes = await clickTabByText(br, 'aside[aria-label="Library"]', "Audio");
          if (!audioTabRes) throw new Error("Audio tab did not become clickable");
          await waitForCondition(
            br,
            "Boolean(document.querySelector('aside[aria-label=\"Library\"] input[name=\"sound-search\"]') && document.querySelector('aside[aria-label=\"Library\"] [data-sound-group] button[aria-label^=\"Preview \"]:not(:disabled)'))",
            20_000,
          );
          soundOpenSamples.push(performance.now() - tOpen);

          const sSearch = await getElementBox(br, 'aside[aria-label="Library"] input[name="sound-search"]');
          if (sSearch) {
            await br.clickAt(sSearch.cx, sSearch.cy);
            await br.evaluate("window.__PERF_OBS__.reset()");
            const keyTimes = await br.typeChars("whoosh");
            const sObs = await br.evaluate("window.__PERF_OBS__.snapshot()");
            soundSearchKeySamples.push(...keyTimes);
            soundSearchInpSamples.push(sObs.maxEventMs);
            await br.evaluate(`(() => {
              const el = document.querySelector('aside[aria-label="Library"] input[name="sound-search"]');
              if (el) {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                setter.call(el, '');
                if (el._valueTracker) el._valueTracker.setValue('__reset__');
                el.dispatchEvent(new Event('input', { bubbles: true }));
              }
            })()`);
            await sleep(200);
          }

          await sleep(300);
          const mIdle0 = await br.getMetrics();
          await sleep(2000);
          const mIdle1 = await br.getMetrics();
          meterIdleScriptMsSamples.push(
            +(((mIdle1.ScriptDuration ?? 0) - (mIdle0.ScriptDuration ?? 0)) * 1000).toFixed(3),
          );

          const prevBox = await getElementBox(
            br,
            'aside[aria-label="Library"] [data-sound-group] button[aria-label^="Preview "]:not(:disabled)',
          );
          if (prevBox) {
            const tWave = performance.now();
            await br.clickAt(prevBox.cx, prevBox.cy);
            try {
              await waitForCondition(
                br,
                "(() => { const w = document.querySelector('.group\\\\/audition > div[aria-hidden=\"true\"]:not([hidden])'); if (!w) return false; const r = w.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()",
                8_000,
              );
              waveformRenderSamples.push(performance.now() - tWave);
            } catch {}
            const pausePrev = await getElementBox(
              br,
              'aside[aria-label="Library"] [data-sound-group] button[aria-label^="Pause "]',
            );
            if (pausePrev) await br.clickAt(pausePrev.cx, pausePrev.cy);
          }

          const playBox = await getElementBox(br, 'button[aria-label="Play"]');
          if (playBox) {
            await br.clickAt(playBox.cx, playBox.cy);
            const mPlay0 = await br.getMetrics();
            await sleep(2000);
            const mPlay1 = await br.getMetrics();
            meterPlayScriptMsSamples.push(
              +(((mPlay1.ScriptDuration ?? 0) - (mPlay0.ScriptDuration ?? 0)) * 1000).toFixed(3),
            );
            const pauseBox = await getElementBox(br, 'button[aria-label="Pause"]');
            if (pauseBox) await br.clickAt(pauseBox.cx, pauseBox.cy);
          }
        }

        const metricsAfter = await br.getMetrics();
        const heapAfterMB = +((metricsAfter.JSHeapUsedSize ?? 0) / (1024 * 1024)).toFixed(2);
        heapAfterSamples.push(heapAfterMB);
        heapDeltaSamples.push(+(heapAfterMB - heapBeforeMB).toFixed(2));

        if (wantScopes.ui && liteSrv) {
          await br.evaluate("window.__PERF_OBS__.reset()");
          const tLite = performance.now();
          await br.send("Page.navigate", { url: `${liteSrv.url}/` });
          await waitForCondition(
            br,
            "Boolean(document.querySelector('button[aria-label=\"Play\"]') && document.querySelector('[role=\"tablist\"][aria-label=\"Filter notes by status\"]'))",
            30_000,
          );
          await br.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
          liteColdTtiSamples.push(performance.now() - tLite);
          const liteObs = await br.evaluate("window.__PERF_OBS__.snapshot()");
          liteColdTbtSamples.push(liteObs.tbtMs);
          const liteMetrics = await br.getMetrics();
          liteDomSamples.push(liteMetrics.Nodes ?? 0);

          for (const statusId of ["done", "all", "open"]) {
            const tabBox = await getElementBox(br, `[data-status-filter="${statusId}"]`);
            if (tabBox) {
              const m0 = await br.getMetrics();
              const tTab = performance.now();
              await br.clickAt(tabBox.cx, tabBox.cy);
              await br.evaluate("new Promise(r => requestAnimationFrame(() => r()))");
              liteFilterTabSamples.push(performance.now() - tTab);
              const m1 = await br.getMetrics();
              liteFilterTabTaskSamples.push(
                Math.max(0, +(((m1.TaskDuration ?? 0) - (m0.TaskDuration ?? 0)) * 1000).toFixed(3)),
              );
              if (statusId === "all") {
                liteAllDomSamples.push(m1.Nodes ?? 0);
              }
            }
          }

          const scrubBox = await getElementBox(br, '[aria-label="Playhead"]');
          if (scrubBox) {
            const m0 = await br.getMetrics();
            const st = await br.dragHorizontal(
              scrubBox.x + scrubBox.width * 0.1,
              scrubBox.x + scrubBox.width * 0.85,
              scrubBox.cy,
              30,
            );
            const m1 = await br.getMetrics();
            const delta = Math.max(0, ((m1.TaskDuration ?? 0) - (m0.TaskDuration ?? 0)) * 1000);
            liteScrubStepSamples.push(...st);
            liteScrubTaskMsPerStepSamples.push(+(delta / 30).toFixed(3));
          }
        }
      } finally {
        await br.close();
      }
    }
  } finally {
    await liveSrv?.stop();
    await liteSrv?.stop();
  }

  let offlineRender = null;
  if (wantScopes.stage && !opts.skipOfflineRender) {
    const outMp4 = join(fixture.projectDir, "renders", "span_1-2.5.mp4");
    rmSync(outMp4, { force: true });
    const t0 = performance.now();
    try {
      const renderOut = await runManagedChild(
        process.execPath,
        [
          join(STUDIO_ROOT, "render.mjs"),
          "clip",
          "--span",
          "1,2.5",
          "--fresh-cache",
          "--minutes",
          "3",
        ],
        {
          cwd: fixture.projectDir,
          env: fixture.env,
          timeoutMs: 180_000,
        },
      );
      const totalMs = performance.now() - t0;
      const frames = 45;
      const sceneMatch = /scene built in ([\d.]+)s/.exec(renderOut);
      offlineRender = {
        ok: existsSync(outMp4),
        totalMs: +totalMs.toFixed(1),
        sceneBuildMs: sceneMatch ? +(Number(sceneMatch[1]) * 1000).toFixed(1) : null,
        frames,
        msPerFrame: +(totalMs / frames).toFixed(2),
        fps: +((frames * 1000) / totalMs).toFixed(2),
        renderer: webglRenderer,
      };
    } catch (err) {
      offlineRender = {
        ok: false,
        error: err.message.slice(0, 300),
        renderer: webglRenderer,
      };
    }
  }

  const out = {};
  if (wantScopes.ui) {
    const tabBreakdown = {};
    for (const [k, v] of Object.entries(tabSwitchDetails)) tabBreakdown[k] = summarize(v);
    out.ui = {
      live: {
        coldTtiMs: summarize(coldTtiSamples),
        coldTbtMs: summarize(coldTbtSamples),
        coldLongTasks: summarize(coldLongTasksSamples),
        coldMaxLongTaskMs: summarize(coldMaxLongTaskSamples),
        scrubStepMs: summarize(scrubStepSamples),
        scrubTaskMsPerStep: summarize(scrubTaskMsPerStepSamples),
        scrubReactCommits: summarize(scrubCommitsSamples),
        scrubTbtMs: summarize(scrubTbtSamples),
        scrubDomNodes: summarize(scrubDomSamples),
        playbackReactCommits: summarize(playbackCommitsSamples),
        playbackTbtMs: summarize(playbackTbtSamples),
        tabSwitchMs: summarize(tabSwitchAllSamples),
        tabSwitchTaskMs: summarize(tabSwitchTaskSamples),
        tabBreakdown,
        noteSearchKeyMs: summarize(noteSearchKeySamples),
        noteSearchInpMaxMs: summarize(noteSearchInpMaxSamples),
        noteSearchTbtMs: summarize(noteSearchTbtSamples),
        heapBeforeMB: summarize(heapBeforeSamples),
        heapAfterMB: summarize(heapAfterSamples),
        heapDeltaMB: summarize(heapDeltaSamples),
        consoleErrorCount,
      },
      lite: {
        coldTtiMs: summarize(liteColdTtiSamples),
        coldTbtMs: summarize(liteColdTbtSamples),
        domNodes: summarize(liteDomSamples),
        allNotesDomNodes: summarize(liteAllDomSamples),
        filterTabSwitchMs: summarize(liteFilterTabSamples),
        filterTabSwitchTaskMs: summarize(liteFilterTabTaskSamples),
        scrubStepMs: summarize(liteScrubStepSamples),
        scrubTaskMsPerStep: summarize(liteScrubTaskMsPerStepSamples),
      },
    };
  }
  if (wantScopes.stage) {
    out.stage = {
      webglRenderer,
      scrubDrawMs: summarize(scrubDrawMsSamples),
      scrubRenderedFrames: summarize(scrubRenderedFramesSamples),
      scrubUniqueTimes: summarize(scrubUniqueTimesSamples),
      scrubStepMs: summarize(scrubStepSamples),
      playbackFps: summarize(playbackFpsSamples),
      playbackDroppedPct: summarize(playbackDroppedPctSamples),
      playbackDrawMs: summarize(playbackDrawMsSamples),
      playbackRenderedFrames: summarize(playbackRenderedFramesSamples),
      frameSeekMs: summarize(frameSeekSamples),
      stillCaptureMs: summarize(stillCaptureSamples),
      offlineRender,
    };
  }
  if (wantScopes.audio) {
    out.audio = {
      soundPanelOpenMs: summarize(soundOpenSamples),
      soundSearchKeyMs: summarize(soundSearchKeySamples),
      soundSearchInpMaxMs: summarize(soundSearchInpSamples),
      waveformDecodeAndRenderMs: summarize(waveformRenderSamples),
      meterIdleScript2sMs: summarize(meterIdleScriptMsSamples),
      meterPlaybackScript2sMs: summarize(meterPlayScriptMsSamples),
    };
  }
  return out;
}

function getCommitSha() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: WORKTREE_ROOT,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fixture = prepareFixture({ resetMutable: opts.resetFixture });
  const want = {
    server: opts.scope === "all" || opts.scope === "server",
    ui: opts.scope === "all" || opts.scope === "ui",
    stage: opts.scope === "all" || opts.scope === "stage",
    audio: opts.scope === "all" || opts.scope === "audio",
  };

  const results = {
    meta: {
      timestamp: new Date().toISOString(),
      commit: getCommitSha(),
      scope: opts.scope,
      runs: opts.runs,
      apiRuns: opts.apiRuns,
      fixture: "empty-pot",
    },
    metrics: {},
  };

  if (want.server) {
    console.error("[eval] Running server/build/payload suite...");
    results.metrics.server = await runServerSuite(fixture, opts);
  }
  if (want.ui || want.stage || want.audio) {
    console.error(`[eval] Running browser suites (${Object.entries(want).filter(([k, v]) => v && k !== "server").map(([k]) => k).join(", ")})...`);
    const browserMetrics = await runUiAndStageAndAudioSuites(fixture, opts, want);
    Object.assign(results.metrics, browserMetrics);
  }

  if (opts.saveBaseline) {
    writeFileSync(BASELINE_PATH, JSON.stringify(results, null, 2));
    console.error(`[eval] Saved baseline to ${BASELINE_PATH}`);
  }
  if (opts.outPath) {
    mkdirSync(dirname(opts.outPath), { recursive: true });
    writeFileSync(opts.outPath, JSON.stringify(results, null, 2));
  } else if (!opts.saveBaseline) {
    mkdirSync(RUNS_DIR, { recursive: true });
    const latestPath = join(RUNS_DIR, `eval-${opts.scope}-${Date.now()}.json`);
    writeFileSync(latestPath, JSON.stringify(results, null, 2));
    console.error(`[eval] Wrote run JSON to ${latestPath}`);
  }

  if (!opts.saveBaseline && existsSync(opts.comparePath)) {
    const base = JSON.parse(readFileSync(opts.comparePath, "utf8"));
    const rows = compareMetrics(results.metrics, base.metrics ?? base);
    console.log(`\n=== PERF COMPARISON VS BASELINE (${base.meta?.commit ?? "baseline"}) ===`);
    for (const r of rows) {
      if (r.current === null) continue;
      const pct = r.improvementPct === null ? "n/a" : `${r.improvementPct >= 0 ? "+" : ""}${r.improvementPct}%`;
      const mark = r.improvementPct !== null && r.improvementPct >= 90 ? " [>=90% OK]" : "";
      console.log(
        `${r.metric.padEnd(54)} base=${String(r.baseline).padStart(9)}  cur=${String(r.current).padStart(9)}  target90=${String(r.target90).padStart(9)}  ${pct}${mark}`,
      );
    }
  } else {
    console.log(JSON.stringify(results, null, 2));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
