import { spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs } from "./cli.mjs";
import { parseFileJson } from "./file-json.ts";
import {
  killProcessTreeAsync,
  matchBunScriptCmdline,
  readProcessCmdline,
} from "./kill-process.mjs";
import {
  closeRoute,
  closeStaleTailscaleRoutes,
  hostsFromServeStatus,
  openRoute,
  readTailscaleDnsHost,
  readTailscaleServeStatus,
  tailscaleHostsForPort,
  waitForTailscaleInfo,
} from "./tailscale-route.mjs";

const HELP = `Live Studio Lite for one film: lightweight desktop & mobile video review & notes with zero file watchers and zero Three.js.
Run inside the film (or set LIVE_PROJECT). Defaults to the film's studio port + 1000 (fallback 5321).
  bun run studio:lite [port]            start in the foreground and open http://localhost:<port> (or Tailscale link)
  bun run studio:lite [port] --detach   start in the background, wait for readiness, print URLs, pid and log path (already running: the same, exit 0)
  bun run studio:lite --status          check whether this film's lite studio is running and print its URL and pid
  bun run studio:lite --stop            stop this film's recorded lite studio process
  bun run studio:lite [port] --lan      reachable from other machines on the network too (combinable with --detach)
Pass the film's studio port explicitly (when full studio is stopped) to reuse an existing Tailscale Serve route.
Process state is stored in renders/live/studio-lite.json (separate from full studio's studio.json).`;

const DETACH_TIMEOUT_MS = 60_000;
const DETACH_POLL_MS = 100;
const RETRYABLE_RENAME = new Set(["EPERM", "EBUSY", "EACCES"]);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const canonicalPath = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export const sameProjectPath = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ra = canonicalPath(a);
  const rb = canonicalPath(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
};

export const defaultLitePort = (projectDir) => {
  try {
    const pkg = parseFileJson(readFileSync(join(projectDir, "package.json"), "utf8"));
    const match = /live\.mjs\s+(\d+)/.exec(pkg?.scripts?.studio ?? "");
    if (match) {
      const candidate = Number(match[1]) + 1000;
      if (Number.isInteger(candidate) && candidate >= 1024 && candidate <= 65535) return candidate;
    }
  } catch {}
  return 5321;
};

const readStudioInfo = (file) => {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const writeStudioInfo = async (file, info) => {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(info));
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, file);
        return;
      } catch (e) {
        if (!RETRYABLE_RENAME.has(e?.code) || attempt >= 5) throw e;
        await sleep(25 * (attempt + 1));
      }
    }
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {}
    throw e;
  }
};

export { closeStaleTailscaleRoutes };

const normHost = (name) =>
  String(name ?? "")
    .trim()
    .replace(/:\d+$/, "")
    .toLowerCase();

const isKnownHost = (host, hosts = []) => {
  const n = (host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (n === "localhost" || n === "[::1]" || /^\d+\.\d+\.\d+\.\d+$/.test(n)) return true;
  const allowed = typeof hosts === "function" ? hosts() : hosts;
  return allowed.includes(n);
};

const isLoopbackHost = (host, port) => {
  const lower = String(host ?? "").trim().toLowerCase();
  return (
    lower === `127.0.0.1:${port}` || lower === `localhost:${port}` || lower === `[::1]:${port}`
  );
};

const fromElsewhere = (req, host, allowedHosts = [], port = null) => {
  const site = req.headers.get("sec-fetch-site");
  if (site) {
    return (
      site !== "same-origin" &&
      site !== "none" &&
      !(
        req.method === "GET" &&
        req.headers.get("sec-fetch-mode") === "navigate" &&
        req.headers.get("sec-fetch-dest") === "document"
      )
    );
  }
  if (req.method === "GET" || req.method === "HEAD") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const originUrl = new URL(origin);
    if (originUrl.host === host) return false;
    const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    if (fwdHost && originUrl.host === fwdHost && isKnownHost(fwdHost, allowedHosts)) return false;
    const allowed = typeof allowedHosts === "function" ? allowedHosts() : allowedHosts;
    const originName = normHost(originUrl.host);
    if (port !== null && isLoopbackHost(host, port) && allowed.includes(originName)) return false;
    return true;
  } catch {
    return true;
  }
};

const createHostAllowlist = (projectDir) => {
  const hostsFile = join(projectDir, ".live_hosts");
  let stamp = "";
  let fileHosts = [];
  const runtimeHosts = new Set();
  const readFileHosts = () => {
    let st;
    try {
      st = statSync(hostsFile, { throwIfNoEntry: false });
    } catch {
      fileHosts = [];
      stamp = "";
      return fileHosts;
    }
    const nextStamp = st?.isFile() ? `${st.mtimeMs}:${st.ctimeMs}:${st.size}` : "missing";
    if (nextStamp !== stamp) {
      stamp = nextStamp;
      if (nextStamp === "missing") {
        fileHosts = [];
      } else {
        try {
          fileHosts = readFileSync(hostsFile, "utf8").split(/\s+/).map(normHost).filter(Boolean);
        } catch {
          fileHosts = [];
          stamp = "";
        }
      }
    }
    return fileHosts;
  };
  return {
    allow: (name) => {
      const clean = normHost(name);
      if (clean) runtimeHosts.add(clean);
      return clean;
    },
    list: () => [...new Set([...readFileHosts(), ...runtimeHosts])],
  };
};

export const isLiteProcessCmdline = (cmdline, expectedPort) =>
  matchBunScriptCmdline(cmdline, "lite.mjs", { expectedPort });

const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

const probeLite = async (port, project) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/film.json`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return { ok: false, otherProject: null };
    const meta = await res.json();
    if (!meta || typeof meta !== "object") return { ok: false, otherProject: null };
    if (sameProjectPath(meta.project, project) && meta.port === port && meta.lite === true) {
      return { ok: true, meta, otherProject: null };
    }
    return {
      ok: false,
      otherProject: typeof meta.project === "string" ? meta.project : null,
    };
  } catch {
    return { ok: false, otherProject: null };
  }
};

const logTail = (file, maxLines = 30) => {
  try {
    const text = readFileSync(file, "utf8").trimEnd();
    if (!text) return "";
    return text.split(/\r?\n/).slice(-maxLines).join("\n");
  } catch {
    return "";
  }
};

const terminatePid = async (pid) => {
  if (!isPidAlive(pid)) return true;
  if (process.platform === "win32") {
    await killProcessTreeAsync(pid, () => {
      try {
        process.kill(pid);
      } catch {}
    });
  } else {
    try {
      process.kill(pid, "SIGTERM");
    } catch (e) {
      if (e?.code === "ESRCH") return true;
    }
    const gracefulEnd = Date.now() + 5000;
    while (Date.now() < gracefulEnd) {
      if (!isPidAlive(pid)) return true;
      await sleep(50);
    }
    await killProcessTreeAsync(pid, () => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    });
  }
  const hardEnd = Date.now() + 2000;
  while (Date.now() < hardEnd) {
    if (!isPidAlive(pid)) return true;
    await sleep(50);
  }
  return !isPidAlive(pid);
};

const waitPendingOpen = (wait, timeout) =>
  new Promise((done) => {
    const timer = setTimeout(done, timeout);
    timer.unref?.();
    void wait.finally(() => {
      clearTimeout(timer);
      done();
    });
  });

export const createTailscalePortTracker = ({
  isStopped = () => false,
  closeRouteFn = closeRoute,
} = {}) => {
  const openedTailscalePorts = [];
  const closingRoutes = new Map();
  let pendingOpenWait = null;
  let resolvePendingOpen = null;
  const removePort = (httpsPort) => {
    const idx = openedTailscalePorts.indexOf(httpsPort);
    if (idx !== -1) openedTailscalePorts.splice(idx, 1);
  };
  const finishPendingOpen = () => {
    const resolveWait = resolvePendingOpen;
    resolvePendingOpen = null;
    pendingOpenWait = null;
    resolveWait?.();
  };
  const closePort = (httpsPort, timeout = 1500) => {
    removePort(httpsPort);
    const existing = closingRoutes.get(httpsPort);
    if (existing) return existing;
    const job = Promise.resolve()
      .then(() => closeRouteFn(httpsPort, timeout))
      .catch(() => false);
    closingRoutes.set(httpsPort, job);
    return job;
  };
  const onOpen = (httpsPort) => {
    if (!Number.isInteger(httpsPort)) return;
    if (!openedTailscalePorts.includes(httpsPort)) {
      openedTailscalePorts.push(httpsPort);
    }
    if (isStopped()) {
      void closePort(httpsPort);
    }
    finishPendingOpen();
  };
  const beginOpen = () => {
    if (!pendingOpenWait) {
      pendingOpenWait = new Promise((resolveWait) => {
        resolvePendingOpen = resolveWait;
      });
    }
    return finishPendingOpen;
  };
  const closeAll = async (ports = [], timeout = 1500) => {
    if (pendingOpenWait) {
      await waitPendingOpen(pendingOpenWait, timeout);
    }
    const targets = new Set([...openedTailscalePorts, ...ports]);
    const jobs = [];
    for (const httpsPort of targets) {
      if (Number.isInteger(httpsPort)) jobs.push(closePort(httpsPort, timeout));
    }
    for (const job of closingRoutes.values()) {
      if (!jobs.includes(job)) jobs.push(job);
    }
    await Promise.all(jobs);
  };
  return {
    ports: openedTailscalePorts,
    onOpen,
    beginOpen,
    closePort,
    closeAll,
    hasPending: () =>
      openedTailscalePorts.length > 0 || closingRoutes.size > 0 || pendingOpenWait !== null,
  };
};

export async function tailscaleLink(
  hosts,
  port,
  preloadedStatus,
  {
    isStopped = () => false,
    onOpen,
    onOpenStart,
    readStatus = readTailscaleServeStatus,
    openRouteFn = openRoute,
    closeRouteFn = closeRoute,
  } = {},
) {
  if (isStopped()) return { links: [], openedPorts: [] };
  const parsed = preloadedStatus !== undefined ? preloadedStatus : await readStatus(2500);
  if (isStopped()) return { links: [], openedPorts: [] };
  const web = parsed ? (parsed.Web ?? {}) : null;
  if (!web) {
    console.log(
      "Tailscale is not answering: start the Tailscale app (often not running after a reboot); its links come back with it",
    );
    return { links: [], openedPorts: [] };
  }
  const openedPorts = [];
  let mine = tailscaleHostsForPort(parsed, port);
  if (!mine.length) {
    if (isStopped()) return { links: [], openedPorts: [] };
    const endOpen = onOpenStart?.();
    let openedStatus;
    try {
      openedStatus = await openRouteFn(port, parsed, {
        onOpen: (httpsPort) => {
          if (!openedPorts.includes(httpsPort)) openedPorts.push(httpsPort);
          onOpen?.(httpsPort);
        },
      });
    } finally {
      endOpen?.();
    }
    if (isStopped()) {
      if (openedPorts.length) {
        await Promise.all(openedPorts.map((httpsPort) => closeRouteFn(httpsPort, 1500)));
      }
      return { links: [], openedPorts: [] };
    }
    mine = tailscaleHostsForPort(openedStatus, port);
  }
  if (isStopped()) {
    if (openedPorts.length) {
      await Promise.all(openedPorts.map((httpsPort) => closeRouteFn(httpsPort, 1500)));
    }
    return { links: [], openedPorts: [] };
  }
  if (!mine.length) {
    console.log(
      `no Tailscale link to port ${port}: tailscale serve --bg --https=<a free port> http://127.0.0.1:${port}`,
    );
    return { links: [], openedPorts };
  }
  const links = [];
  for (const host of mine) {
    hosts.allow(host);
    const url = `https://${host}`;
    links.push(url);
    console.log(`creator's link: ${url}`);
  }
  return { links, openedPorts };
}

async function runStatus(project, infoFile, logFile, fallbackPort) {
  const info = readStudioInfo(infoFile);
  const running =
    info &&
    sameProjectPath(info.project, project) &&
    Number.isInteger(info.port) &&
    (!Number.isInteger(info.pid) || isPidAlive(info.pid)) &&
    (await probeLite(info.port, project)).ok;
  if (!running) {
    if (Number.isInteger(fallbackPort) && (await probeLite(fallbackPort, project)).ok) {
      console.log(`studio:lite running at http://localhost:${fallbackPort}`);
      console.log("pid: unknown (lockfile missing)");
      console.log(`project: ${project}`);
      if (existsSync(logFile)) console.log(`log: ${logFile}`);
      process.exit(0);
    }
    console.log(`studio:lite is not running (${project})`);
    process.exit(1);
  }
  console.log(`studio:lite running at http://localhost:${info.port}`);
  for (const url of Array.isArray(info.tailscale) ? info.tailscale : []) {
    console.log(`creator's link: ${url}`);
  }
  console.log(`pid: ${info.pid ?? "unknown"}`);
  console.log(`project: ${project}`);
  if (existsSync(logFile)) console.log(`log: ${logFile}`);
  process.exit(0);
}

async function runStop(project, infoFile) {
  if (!existsSync(infoFile)) {
    console.log("studio:lite is not running");
    process.exit(0);
  }
  const info = readStudioInfo(infoFile);
  if (!info) {
    console.error("renders/live/studio-lite.json is unreadable: refusing to stop anything");
    process.exit(1);
  }
  if (!sameProjectPath(info.project, project)) {
    console.error(
      `renders/live/studio-lite.json belongs to another film (${info.project ?? "unknown"}): refusing to stop pid ${info.pid ?? "unknown"}`,
    );
    process.exit(1);
  }
  if (!Number.isInteger(info.pid) || info.pid <= 0 || info.pid === process.pid) {
    console.error("renders/live/studio-lite.json has no valid pid: cannot stop safely");
    process.exit(1);
  }
  if (!Number.isInteger(info.port) || info.port <= 0 || info.port > 65535) {
    console.error("renders/live/studio-lite.json has no valid port: cannot stop safely");
    process.exit(1);
  }
  const clearStaleInfo = async () => {
    if (readStudioInfo(infoFile)?.pid !== info.pid) return;
    await closeStaleTailscaleRoutes(info);
    if (readStudioInfo(infoFile)?.pid === info.pid) rmSync(infoFile, { force: true });
  };
  if (!isPidAlive(info.pid)) {
    await clearStaleInfo();
    console.log(`studio:lite is not running (cleared stale pid ${info.pid})`);
    process.exit(0);
  }
  const probe = await probeLite(info.port, project);
  const proc = readProcessCmdline(info.pid);
  if (!proc.ok) {
    console.error(`could not verify studio:lite process pid ${info.pid}: refusing to stop`);
    process.exit(1);
  }
  if (!proc.cmdline) {
    if (isPidAlive(info.pid) && probe.ok) {
      console.error(
        `could not read command line for running studio:lite pid ${info.pid}: refusing to stop`,
      );
      process.exit(1);
    }
    await clearStaleInfo();
    console.log(`studio:lite is not running (cleared stale pid ${info.pid})`);
    process.exit(0);
  }
  if (!isLiteProcessCmdline(proc.cmdline, info.port)) {
    if (!probe.ok) {
      await clearStaleInfo();
      console.log(
        `studio:lite is not running (pid ${info.pid} is not a studio:lite process; cleared stale studio-lite.json)`,
      );
      process.exit(0);
    }
    console.error(`pid ${info.pid} is not a studio:lite process: refusing to stop it`);
    process.exit(1);
  }
  if (probe.otherProject && !sameProjectPath(probe.otherProject, project)) {
    console.error(
      `port ${info.port} is serving another film (${probe.otherProject}): refusing to stop pid ${info.pid}`,
    );
    process.exit(1);
  }
  const stopped = await terminatePid(info.pid);
  if (!stopped) {
    console.error(`could not stop studio:lite pid ${info.pid}`);
    process.exit(1);
  }
  if (Array.isArray(info.openedTailscalePorts) && info.openedTailscalePorts.length) {
    await Promise.all(info.openedTailscalePorts.map((httpsPort) => closeRoute(httpsPort)));
  }
  if (readStudioInfo(infoFile)?.pid === info.pid) rmSync(infoFile, { force: true });
  console.log(`stopped studio:lite (pid ${info.pid}, port ${info.port})`);
  process.exit(0);
}

function printLive(port, info, logFile, state = "live") {
  console.log(`studio:lite ${state} at http://localhost:${port}`);
  for (const url of Array.isArray(info.tailscale) ? info.tailscale : []) {
    console.log(`creator's link: ${url}`);
  }
  if (info.pid) console.log(`pid: ${info.pid}`);
  console.log(`log: ${logFile}`);
}

async function runDetach(project, work, infoFile, logFile, port, lan) {
  const existing = readStudioInfo(infoFile);
  if (
    existing &&
    sameProjectPath(existing.project, project) &&
    Number.isInteger(existing.port) &&
    (!Number.isInteger(existing.pid) || isPidAlive(existing.pid)) &&
    (await probeLite(existing.port, project)).ok
  ) {
    if (lan) {
      console.error(
        `this film's studio:lite already runs at http://localhost:${existing.port}: stop it first (bun run studio:lite --stop), then start it with --lan`,
      );
      process.exit(1);
    }
    printLive(existing.port, existing, logFile, "already running");
    process.exit(0);
  }
  mkdirSync(work, { recursive: true });
  const logFd = openSync(logFile, "w");
  const childArgs = [fileURLToPath(import.meta.url), String(port), ...(lan ? ["--lan"] : [])];
  let child;
  try {
    child = spawn(process.execPath, childArgs, {
      cwd: process.cwd(),
      env: { ...process.env, LIVE_PROJECT: project },
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd, logFd],
    });
  } finally {
    closeSync(logFd);
  }
  let exited = null;
  let spawnErr = null;
  child.once("exit", (code, signal) => {
    exited = { code, signal };
  });
  child.once("error", (err) => {
    spawnErr = err;
  });

  const deadline = Date.now() + DETACH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (spawnErr) {
      console.error(`studio:lite failed to start: ${spawnErr.message}`);
      const tail = logTail(logFile);
      if (tail) console.error(tail);
      process.exit(1);
    }
    if (exited) {
      const why = exited.code !== null ? `code ${exited.code}` : `signal ${exited.signal}`;
      console.error(`studio:lite exited early (${why})`);
      const tail = logTail(logFile);
      if (tail) console.error(tail);
      process.exit(1);
    }
    const info = readStudioInfo(infoFile);
    if (
      info &&
      info.pid === child.pid &&
      info.port === port &&
      sameProjectPath(info.project, project) &&
      (await probeLite(port, project)).ok
    ) {
      const settled = await waitForTailscaleInfo(() => readStudioInfo(infoFile), child.pid, info, {
        isStopped: () => Boolean(exited),
      });
      if (exited) continue;
      child.unref();
      printLive(port, settled, logFile);
      process.exit(0);
    }
    await sleep(DETACH_POLL_MS);
  }

  if (child.pid && isPidAlive(child.pid)) await terminatePid(child.pid);
  const timedOutInfo = readStudioInfo(infoFile);
  if (child.pid && timedOutInfo?.pid === child.pid) {
    await closeStaleTailscaleRoutes(timedOutInfo);
    if (readStudioInfo(infoFile)?.pid === child.pid) rmSync(infoFile, { force: true });
  }
  console.error(`studio:lite did not become ready within ${DETACH_TIMEOUT_MS / 1000}s`);
  const tail = logTail(logFile);
  if (tail) console.error(tail);
  process.exit(1);
}

async function main() {
  const argv = process.argv.slice(2);
  const portArg = /^\d+$/.test(argv[0] ?? "") ? argv.shift() : undefined;
  if (/^\d+$/.test(argv[0] ?? "") || argv.some((a) => /^--port(=|$)/.test(a))) {
    console.error(
      "pass at most one positional port (bun run studio:lite [port] [--detach|--lan]); do not use --port",
    );
    process.exit(2);
  }
  const parsedArgv = cliArgs(HELP, ["--lan", "--detach", "--stop", "--status"], 0, argv);
  if (portArg !== undefined) {
    const parsed = Number(portArg);
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      console.error(`port must be a number from 1024 to 65535, got ${portArg}`);
      process.exit(2);
    }
  }
  const LAN = parsedArgv.includes("--lan");
  const DETACH = parsedArgv.includes("--detach");
  const STOP = parsedArgv.includes("--stop");
  const STATUS = parsedArgv.includes("--status");
  const modes = [DETACH && "--detach", STOP && "--stop", STATUS && "--status"].filter(Boolean);
  if (modes.length > 1) {
    console.error(`choose only one of ${modes.join(", ")} (--help for more)`);
    process.exit(2);
  }
  if (LAN && (STOP || STATUS)) {
    console.error("--lan only applies when starting studio:lite (--help for more)");
    process.exit(2);
  }

  const PROJECT = resolve(process.env.LIVE_PROJECT ?? process.cwd());
  if (!existsSync(join(PROJECT, "src/scene.ts"))) {
    console.error(`${PROJECT} has no src/scene.ts: run this inside a film, or try bun run demo`);
    process.exit(1);
  }

  const PORT = portArg ? Number(portArg) : defaultLitePort(PROJECT);
  const work = join(PROJECT, "renders/live");
  const infoFile = join(work, "studio-lite.json");
  const logFile = join(work, "studio-lite.log");

  if (STATUS) return runStatus(PROJECT, infoFile, logFile, PORT);
  if (STOP) return runStop(PROJECT, infoFile);
  if (DETACH) return runDetach(PROJECT, work, infoFile, logFile, PORT, LAN);

  const existing = readStudioInfo(infoFile);
  if (
    existing &&
    sameProjectPath(existing.project, PROJECT) &&
    Number.isInteger(existing.port) &&
    (!Number.isInteger(existing.pid) || isPidAlive(existing.pid)) &&
    (await probeLite(existing.port, PROJECT)).ok
  ) {
    console.error(
      `this film's studio:lite already runs at http://localhost:${existing.port}${existing.pid ? ` (pid ${existing.pid})` : ""}: use that one, or stop it first (bun run studio:lite --stop)`,
    );
    process.exit(1);
  }

  mkdirSync(work, { recursive: true });
  const buildOpts = {
    ...(process.env.LIVE_LITE_ROOT ? { root: process.env.LIVE_LITE_ROOT } : {}),
    ...(process.env.LIVE_LITE_OUT ? { outDir: process.env.LIVE_LITE_OUT } : {}),
  };
  const preTailscaleStatusPromise = readTailscaleServeStatus(2500).catch(() => null);
  const preTailscaleDnsPromise = readTailscaleDnsHost(1200).catch(() => null);
  const [{ createLiteApi }, { ensureLitePage }] = await Promise.all([
    import("./lite-api.mjs"),
    import("./lite-page.mjs"),
  ]);
  const page = await ensureLitePage(buildOpts);
  const hosts = createHostAllowlist(PROJECT);
  const preTailscaleDns = await Promise.race([preTailscaleDnsPromise, sleep(250).then(() => null)]);
  if (preTailscaleDns) hosts.allow(preTailscaleDns);
  const preTailscaleStatus = await Promise.race([
    preTailscaleStatusPromise,
    sleep(250).then(() => undefined),
  ]);
  if (preTailscaleStatus) {
    for (const h of hostsFromServeStatus(preTailscaleStatus)) hosts.allow(h);
  }
  const api = createLiteApi({ projectDir: PROJECT, page, port: PORT });

  let stopped = false;
  const servers = [];
  const stopServers = () => {
    for (const srv of servers) {
      try {
        srv.stop(true);
      } catch {}
    }
    servers.length = 0;
  };
  const cleanInfoFile = () => {
    stopped = true;
    const cur = readStudioInfo(infoFile);
    if (cur?.pid === process.pid && sameProjectPath(cur.project, PROJECT)) {
      rmSync(infoFile, { force: true });
    }
  };
  const tailscalePorts = createTailscalePortTracker({
    isStopped: () => stopped,
  });
  process.once("exit", () => {
    cleanInfoFile();
    try {
      void api.close().catch(() => {});
    } catch {}
  });
  let signalExitStarted = false;
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      if (signalExitStarted) return;
      signalExitStarted = true;
      stopServers();
      cleanInfoFile();
      void (async () => {
        try {
          await api.close();
        } catch {}
        if (tailscalePorts.hasPending()) {
          await tailscalePorts.closeAll([], 1500).catch(() => {});
        }
      })().finally(() => process.exit(0));
    });
  }

  const serve = {
    port: PORT,
    idleTimeout: 255,
    async fetch(req, server) {
      server.timeout(req, 0);
      const host = req.headers.get("host");
      const allowedHosts = () => hosts.list();
      if (!isKnownHost(host, allowedHosts) || fromElsewhere(req, host, allowedHosts, PORT)) {
        return new Response(null, { status: 403 });
      }
      try {
        decodeURI(new URL(req.url).pathname);
      } catch {
        return new Response(null, { status: 400 });
      }
      const res = await api.fetch(req);
      res.headers.set("cross-origin-resource-policy", "same-origin");
      res.headers.set(
        "content-security-policy",
        "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
      );
      res.headers.set("x-content-type-options", "nosniff");
      return res;
    },
  };

  try {
    servers.push(Bun.serve({ ...serve, hostname: LAN ? "0.0.0.0" : "127.0.0.1" }));
  } catch (err) {
    cleanInfoFile();
    try {
      await api.close();
    } catch {}
    const busy = err?.code === "EADDRINUSE" || /address already in use/i.test(err?.message ?? "");
    console.error(
      busy
        ? `port ${PORT} is already in use: stop the other process or pass a different port (bun run studio:lite <port>)`
        : `studio:lite could not listen on port ${PORT}: ${err?.message ?? err}`,
    );
    process.exit(1);
  }
  try {
    servers.push(Bun.serve({ ...serve, hostname: "::1" }));
  } catch (err) {
    const code = err?.code;
    if (code !== "EADDRINUSE" && code !== "EAFNOSUPPORT" && code !== "EADDRNOTAVAIL") {
      console.warn(`studio:lite could not bind IPv6 ::1:${PORT}: ${err?.message ?? err}`);
    }
  }

  console.log(`studio:lite live at http://localhost:${PORT}${page.cached ? " (cached)" : ""}`);
  const baseInfo = {
    port: PORT,
    project: PROJECT,
    pid: process.pid,
    mode: "lite",
  };
  await writeStudioInfo(infoFile, baseInfo);
  const warmTimer = setTimeout(() => {
    if (stopped) return;
    const warmHeaders = { "accept-encoding": "br" };
    for (const path of ["/api/notes", "/api/compare-videos", "/api/film.json"]) {
      void Promise.resolve(api.request(path, { headers: warmHeaders })).catch(() => {});
    }
  }, 40);
  warmTimer.unref?.();
  if (LAN) {
    for (const nets of Object.values(networkInterfaces())) {
      for (const n of nets ?? []) {
        if (n.family === "IPv4" && !n.internal) {
          console.log(
            `no password: anyone on this network can open http://${n.address}:${PORT} and change the notes. tailscale serve is the safe way to a phone`,
          );
        }
      }
    }
  }
  void preTailscaleStatusPromise
    .then((status) =>
      tailscaleLink(hosts, PORT, status, {
        isStopped: () => stopped,
        onOpen: (httpsPort) => tailscalePorts.onOpen(httpsPort),
        onOpenStart: () => tailscalePorts.beginOpen(),
        closeRouteFn: (httpsPort, timeout) => tailscalePorts.closePort(httpsPort, timeout),
      }),
    )
    .catch(() => ({ links: [], openedPorts: [] }))
    .then(async ({ links, openedPorts }) => {
      if (stopped) {
        await tailscalePorts.closeAll(openedPorts, 1500);
        return;
      }
      for (const p of openedPorts) tailscalePorts.onOpen(p);
      if (stopped) {
        await tailscalePorts.closeAll(openedPorts, 1500);
        return;
      }
      const recordedPorts = [...tailscalePorts.ports];
      try {
        await writeStudioInfo(infoFile, {
          ...baseInfo,
          tailscale: links,
          ...(recordedPorts.length ? { openedTailscalePorts: recordedPorts } : {}),
        });
      } catch {}
    });
}

if (import.meta.main) {
  await main();
}
