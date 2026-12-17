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
  writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { createActivity } from "./activity.mjs";
import { cliArgs } from "./cli.mjs";
import {
  killProcessTreeAsync,
  matchBunScriptCmdline,
  readProcessCmdline,
} from "./kill-process.mjs";
import { buildPage } from "./page.mjs";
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

const HELP = `The studio for one film: a live preview the creator watches and edits, with the timeline, notes and render. Run
inside the film (or set LIVE_PROJECT); package.json's studio script carries the film's port.
  bun run studio            then open http://localhost:<port>, or the Tailscale link it prints
  bun run studio --detach   start in the background, wait up to 60s for readiness, print URLs, pid and log path
  bun run studio --status   check whether this film's studio is running and print its URL and pid
  bun run studio --stop     stop this film's recorded studio process
  bun run studio --lan      reachable from other machines on the network too (combinable with --detach)
Saving the film's code offers "New version" on the page, never reloading it unasked; saving sound.py or anything
package.json lists under "live-studio".sound remixes. Press V (or click Compare) in Studio to watch REF|OURS side-by-side
renders from renders/reference/*_vs_*.mp4 (auto-discovered via /api/compare-videos). Problems with the film's data print here (offline: bun run check).
Ctrl+C or --stop stops it; a port still taken after that belongs to a studio left running.`;

const DETACH_TIMEOUT_MS = 60_000;
const DETACH_POLL_MS = 150;

const canonicalPath = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export const sameProjectPath = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ra = canonicalPath(a),
    rb = canonicalPath(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
};

export const readStudioInfo = (file) => {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const createStudioCleanup = ({
  stopSoundKit = () => {},
  voicePlayground,
  cliRunner,
  page,
  film,
  cleanStudioFile = () => {},
  stopServers = () => {},
} = {}) => {
  let stopped = false;
  let stopSoundKitWatch = stopSoundKit;
  const lessonUnwatches = [];
  const stopCli = () => {
    stopped = true;
    const unwatchSoundKit = stopSoundKitWatch;
    stopSoundKitWatch = () => {};
    try {
      unwatchSoundKit();
    } catch {}
    for (const unwatch of lessonUnwatches.splice(0)) {
      try {
        unwatch();
      } catch {}
    }
    try {
      voicePlayground?.close?.();
    } catch {}
    try {
      cliRunner?.stopActive?.();
    } catch {}
    try {
      void page?.close?.();
    } catch {}
  };
  return {
    isStopped: () => stopped,
    setSoundKitUnwatch: (fn) => {
      if (stopped) {
        try {
          fn?.();
        } catch {}
        return;
      }
      stopSoundKitWatch = typeof fn === "function" ? fn : () => {};
    },
    addLessonUnwatch: (fn) => {
      if (typeof fn !== "function") return;
      if (stopped) {
        try {
          fn();
        } catch {}
        return;
      }
      lessonUnwatches.push(fn);
    },
    stopCli,
    stopOnBindError: () => {
      stopCli();
      try {
        film?.stop?.();
      } catch {}
      cleanStudioFile();
    },
    stopOnSignal: () => {
      stopServers();
      stopCli();
      try {
        film?.stop?.();
      } catch {}
      cleanStudioFile();
    },
  };
};

const RETRYABLE_RENAME = new Set(["EPERM", "EBUSY", "EACCES"]);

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

export { closeStaleTailscaleRoutes, tailscaleHostsForPort };

export const isKnownHost = (host, hosts = []) => {
  const n = (host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (n === "localhost" || n === "[::1]" || /^\d+\.\d+\.\d+\.\d+$/.test(n)) return true;
  const allowed = typeof hosts === "function" ? hosts() : hosts;
  return allowed.includes(n);
};

export const isStudioProcessCmdline = (cmdline, expectedPort) =>
  matchBunScriptCmdline(cmdline, "live.mjs", { expectedPort, defaultPort: 4321 });

const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const probeStudio = async (port, project) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/film.json`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return { ok: false, otherProject: null };
    const meta = await res.json();
    if (!meta || typeof meta !== "object") return { ok: false, otherProject: null };
    if (sameProjectPath(meta.project, project) && meta.port === port) {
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

const probeRootStatus = async (port) => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
    return res.status;
  } catch {
    return 0;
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
  film,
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
    const name = host.replace(/:\d+$/, "").toLowerCase();
    film.allowHost(name);
    const url = `https://${host}`;
    links.push(url);
    console.log(`creator's link: ${url}`);
  }
  return { links, openedPorts };
}

async function runStatus(project, studioJson, studioLog, fallbackPort) {
  const info = readStudioInfo(studioJson);
  const running =
    info &&
    sameProjectPath(info.project, project) &&
    Number.isInteger(info.port) &&
    (!Number.isInteger(info.pid) || isPidAlive(info.pid)) &&
    (await probeStudio(info.port, project)).ok;
  if (!running) {
    if (Number.isInteger(fallbackPort) && (await probeStudio(fallbackPort, project)).ok) {
      console.log(`studio running at http://localhost:${fallbackPort}`);
      console.log("pid: unknown (lockfile missing)");
      console.log(`project: ${project}`);
      if (existsSync(studioLog)) console.log(`log: ${studioLog}`);
      process.exit(0);
    }
    console.log(`studio is not running (${project})`);
    process.exit(1);
  }
  console.log(`studio running at http://localhost:${info.port}`);
  for (const url of Array.isArray(info.tailscale) ? info.tailscale : [])
    console.log(`creator's link: ${url}`);
  console.log(`pid: ${info.pid ?? "unknown"}`);
  console.log(`project: ${project}`);
  if (existsSync(studioLog)) console.log(`log: ${studioLog}`);
  process.exit(0);
}

async function runStop(project, studioJson) {
  if (!existsSync(studioJson)) {
    console.log("studio is not running");
    process.exit(0);
  }
  const info = readStudioInfo(studioJson);
  if (!info) {
    console.error("renders/live/studio.json is unreadable: refusing to stop anything");
    process.exit(1);
  }
  if (!sameProjectPath(info.project, project)) {
    console.error(
      `renders/live/studio.json belongs to another film (${info.project ?? "unknown"}): refusing to stop pid ${info.pid ?? "unknown"}`,
    );
    process.exit(1);
  }
  if (!Number.isInteger(info.pid) || info.pid <= 0 || info.pid === process.pid) {
    console.error("renders/live/studio.json has no valid pid: cannot stop safely");
    process.exit(1);
  }
  if (!Number.isInteger(info.port) || info.port <= 0 || info.port > 65535) {
    console.error("renders/live/studio.json has no valid port: cannot stop safely");
    process.exit(1);
  }
  const clearStaleInfo = async () => {
    if (readStudioInfo(studioJson)?.pid !== info.pid) return;
    await closeStaleTailscaleRoutes(info);
    if (readStudioInfo(studioJson)?.pid === info.pid) rmSync(studioJson, { force: true });
  };
  if (!isPidAlive(info.pid)) {
    await clearStaleInfo();
    console.log(`studio is not running (cleared stale pid ${info.pid})`);
    process.exit(0);
  }
  const probe = await probeStudio(info.port, project);
  const proc = readProcessCmdline(info.pid);
  if (!proc.ok) {
    console.error(`could not verify studio process pid ${info.pid}: refusing to stop`);
    process.exit(1);
  }
  if (!proc.cmdline) {
    if (isPidAlive(info.pid) && probe.ok) {
      console.error(
        `could not read command line for running studio pid ${info.pid}: refusing to stop`,
      );
      process.exit(1);
    }
    await clearStaleInfo();
    console.log(`studio is not running (cleared stale pid ${info.pid})`);
    process.exit(0);
  }
  if (!isStudioProcessCmdline(proc.cmdline, info.port)) {
    if (!probe.ok) {
      await clearStaleInfo();
      console.log(
        `studio is not running (pid ${info.pid} is not a studio process; cleared stale studio.json)`,
      );
      process.exit(0);
    }
    console.error(`pid ${info.pid} is not a studio process: refusing to stop it`);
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
    console.error(`could not stop studio pid ${info.pid}`);
    process.exit(1);
  }
  if (Array.isArray(info.openedTailscalePorts) && info.openedTailscalePorts.length) {
    await Promise.all(info.openedTailscalePorts.map((httpsPort) => closeRoute(httpsPort)));
  }
  if (readStudioInfo(studioJson)?.pid === info.pid) rmSync(studioJson, { force: true });
  console.log(`stopped studio (pid ${info.pid}, port ${info.port})`);
  process.exit(0);
}

async function runDetach(project, work, studioJson, studioLog, portArg, port, lan) {
  const existing = readStudioInfo(studioJson);
  if (
    existing &&
    sameProjectPath(existing.project, project) &&
    Number.isInteger(existing.port) &&
    (!Number.isInteger(existing.pid) || isPidAlive(existing.pid)) &&
    (await probeStudio(existing.port, project)).ok
  ) {
    console.error(
      `this film's studio already runs at http://localhost:${existing.port}${existing.pid ? ` (pid ${existing.pid})` : ""}: use that one, or stop it first (bun run studio --stop)`,
    );
    process.exit(1);
  }
  mkdirSync(work, { recursive: true });
  const logFd = openSync(studioLog, "w");
  const childArgs = [
    fileURLToPath(import.meta.url),
    ...(portArg ? [portArg] : []),
    ...(lan ? ["--lan"] : []),
  ];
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
      console.error(`studio failed to start: ${spawnErr.message}`);
      const tail = logTail(studioLog);
      if (tail) console.error(tail);
      process.exit(1);
    }
    if (exited) {
      const why = exited.code !== null ? `code ${exited.code}` : `signal ${exited.signal}`;
      console.error(`studio exited early (${why})`);
      const tail = logTail(studioLog);
      if (tail) console.error(tail);
      process.exit(1);
    }
    const info = readStudioInfo(studioJson);
    if (
      info &&
      info.pid === child.pid &&
      info.port === port &&
      sameProjectPath(info.project, project) &&
      (await probeStudio(port, project)).ok
    ) {
      const rootStatus = await probeRootStatus(port);
      const settled = await waitForTailscaleInfo(
        () => readStudioInfo(studioJson),
        child.pid,
        info,
        { isStopped: () => Boolean(exited) },
      );
      if (exited) continue;
      child.unref();
      console.log(`live at http://localhost:${port}`);
      if (rootStatus === 503)
        console.log(`note: film has a build error (studio is watching; see ${studioLog})`);
      for (const url of Array.isArray(settled.tailscale) ? settled.tailscale : [])
        console.log(`creator's link: ${url}`);
      console.log(`pid: ${settled.pid}`);
      console.log(`log: ${studioLog}`);
      process.exit(0);
    }
    await sleep(DETACH_POLL_MS);
  }

  if (child.pid && isPidAlive(child.pid)) await terminatePid(child.pid);
  const timedOutInfo = readStudioInfo(studioJson);
  if (child.pid && timedOutInfo?.pid === child.pid) {
    await closeStaleTailscaleRoutes(timedOutInfo);
    if (readStudioInfo(studioJson)?.pid === child.pid) rmSync(studioJson, { force: true });
  }
  console.error(`studio did not become ready within ${DETACH_TIMEOUT_MS / 1000}s`);
  const tail = logTail(studioLog);
  if (tail) console.error(tail);
  process.exit(1);
}

async function main() {
  const argv = process.argv.slice(2);
  const portArg = /^\d+$/.test(argv[0] ?? "") ? argv.shift() : undefined;
  if (/^\d+$/.test(argv[0] ?? "") || argv.some((a) => /^--port(=|$)/.test(a))) {
    console.error(
      `the film's port is ${portArg}, set in package.json's "studio" script: change it there, not here (bun run studio)`,
    );
    process.exit(2);
  }
  const parsedArgv = cliArgs(HELP, ["--lan", "--detach", "--stop", "--status"], 0, argv);
  const PORT = Number(portArg) || 4321;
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
    console.error("--lan only applies when starting the studio (--help for more)");
    process.exit(2);
  }

  const PROJECT = resolve(process.env.LIVE_PROJECT ?? process.cwd());
  if (DETACH || STOP || STATUS) {
    if (!existsSync(join(PROJECT, "src/scene.ts"))) {
      console.error(`${PROJECT} has no src/scene.ts: run this inside a film, or try bun run demo`);
      process.exit(1);
    }
    const work = join(PROJECT, "renders/live");
    const studioJson = join(work, "studio.json");
    const studioLog = join(work, "studio.log");
    if (STATUS) return runStatus(PROJECT, studioJson, studioLog, PORT);
    if (STOP) return runStop(PROJECT, studioJson);
    return runDetach(PROJECT, work, studioJson, studioLog, portArg, PORT, LAN);
  }

  const modulesPromise = Promise.all([
    import("./film.mjs"),
    import("./api.mjs"),
    import("./cli-runner.ts"),
    import("./favorites.mjs"),
    import("./lesson-files.mjs"),
    import("./sound-kit.mjs"),
    import("./voice-library.mjs"),
    import("./voice-playground.mjs"),
  ]);
  const [
    { openFilm },
    { createApi },
    { createCliRunner },
    { openFavorites },
    { openLessonFiles },
    { openSoundKit },
    { openVoiceLibrary },
    { openVoicePlayground },
  ] = await modulesPromise;

  const events = new Set();
  const send = (event, data = "") => {
    for (const page of events) {
      void Promise.resolve(page.writeSSE({ event, data: String(data) })).catch(() => {
        events.delete(page);
      });
    }
  };
  const activity = createActivity(send);
  let film;
  try {
    film = openFilm(PROJECT, { send, activity });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const studioJsonPath = join(film.WORK, "studio.json");
  try {
    const existing = readStudioInfo(studioJsonPath);
    if (
      existing &&
      sameProjectPath(existing.project, film.PROJECT) &&
      Number.isInteger(existing.port) &&
      (!Number.isInteger(existing.pid) || isPidAlive(existing.pid)) &&
      (await probeStudio(existing.port, film.PROJECT)).ok
    ) {
      console.error(
        `this film's studio already runs at http://localhost:${existing.port}${existing.pid ? ` (pid ${existing.pid})` : ""}: use that one, or stop it first (bun run studio --stop)`,
      );
      process.exit(1);
    }
  } catch {}

  const preTailscaleStatusPromise = readTailscaleServeStatus(2500).catch(() => null);
  const preTailscaleDnsPromise = readTailscaleDnsHost(1200).catch(() => null);

  let broken = false;
  const pagePromise = buildPage(film, {
    onChange: (files) => {
      const own = film.ownWrites(),
        others = files.filter((f) => !own.includes(resolve(f)));
      send("code", files.length && !others.length ? "own" : "");
      const names = [
        ...new Set(
          others.map((f) => {
            const r = relative(film.PROJECT, resolve(f));
            return r.startsWith("..") || isAbsolute(r)
              ? `studio ${basename(f)}`
              : r.replaceAll("\\", "/");
          }),
        ),
      ];
      if (names.length)
        activity.add({
          surface: "film",
          say: `Changed the code: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`,
        });
      if (broken)
        activity.add({ say: "The film's code builds again", level: "ok", surface: "film" });
      broken = false;
    },
    onError: (message, first) => {
      send("build-error", message);
      if (!broken) {
        const what = stripVTControlCharacters(first?.message ?? "")
            .split("\n")[0]
            .replace(/^\[[^\]]*\]\s*/, "")
            .trim(),
          file = first?.id ? relative(film.PROJECT, first.id).replaceAll("\\", "/") : "",
          where = file && !what.includes(file) ? ` (${file})` : "";
        activity.add({
          say: `The film's code does not build${what ? `: ${what.slice(0, 120)}` : ""}${where}`,
          level: "fail",
          surface: "film",
        });
      }
      broken = true;
    },
  });

  const isLoopbackHost = (host, port) => {
    const lower = String(host ?? "").trim().toLowerCase();
    return (
      lower === `127.0.0.1:${port}` || lower === `localhost:${port}` || lower === `[::1]:${port}`
    );
  };

  const fromElsewhere = (req, host) => {
    const site = req.headers.get("sec-fetch-site");
    if (site)
      return (
        site !== "same-origin" &&
        site !== "none" &&
        !(
          req.method === "GET" &&
          req.headers.get("sec-fetch-mode") === "navigate" &&
          req.headers.get("sec-fetch-dest") === "document"
        )
      );
    if (req.method === "GET" || req.method === "HEAD") return false;
    const origin = req.headers.get("origin");
    if (!origin) return false;
    try {
      const originUrl = new URL(origin);
      if (originUrl.host === host) return false;
      const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
      if (fwdHost && originUrl.host === fwdHost && isKnownHost(fwdHost, () => film.hosts))
        return false;
      const originName = originUrl.host.replace(/:\d+$/, "").toLowerCase();
      if (isLoopbackHost(host, PORT) && film.hosts.includes(originName)) return false;
      return true;
    } catch {
      return true;
    }
  };

  const globalLessons = openLessonFiles();
  const projectLessons = openLessonFiles(join(film.PROJECT, "lessons"));
  const lessons = { all: globalLessons, film: projectLessons };
  const voiceLibrary = openVoiceLibrary({
    project: film.PROJECT,
    onEvent: () => send("voice-library"),
  });
  const cliRunner = createCliRunner(film);
  const favorites = openFavorites();
  const soundKit = openSoundKit();
  const voicePlayground = openVoicePlayground({
    project: film.PROJECT,
    archiveExpiry: true,
    voice: film.voice,
    audioFavorites: favorites,
    cachedVoices: voiceLibrary.voices,
    onAudioFavoritesChanged: () => send("favorites"),
    onEvent: (payload) => send("voice-playground", JSON.stringify(payload)),
    onVoiceChanged: () => send("voice"),
  });
  const page = await pagePromise;
  const preTailscaleDns = await Promise.race([preTailscaleDnsPromise, sleep(250).then(() => null)]);
  if (preTailscaleDns) film.allowHost(preTailscaleDns);
  const preTailscaleStatus = await Promise.race([
    preTailscaleStatusPromise,
    sleep(250).then(() => undefined),
  ]);
  if (preTailscaleStatus) {
    for (const h of hostsFromServeStatus(preTailscaleStatus)) film.allowHost(h);
  }
  const api = createApi(film, {
    page,
    events,
    send,
    activity,
    lessons,
    voiceLibrary,
    favorites,
    soundKit,
    voicePlayground,
    port: PORT,
    cliRunner,
  });
  const cleanStudioFile = () => {
    const cur = readStudioInfo(studioJsonPath);
    if (cur?.pid === process.pid && sameProjectPath(cur.project, film.PROJECT)) {
      rmSync(studioJsonPath, { force: true });
    }
  };
  const servers = [];
  const stopServers = () => {
    for (const srv of servers) {
      try {
        srv.stop(true);
      } catch {}
    }
    servers.length = 0;
  };
  const cleanup = createStudioCleanup({
    voicePlayground,
    cliRunner,
    page,
    film,
    cleanStudioFile,
    stopServers,
  });
  const tailscalePorts = createTailscalePortTracker({
    isStopped: () => cleanup.isStopped(),
  });
  process.once("exit", () => {
    cleanup.stopCli();
    cleanStudioFile();
  });
  let signalExitStarted = false;
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      if (signalExitStarted) return;
      signalExitStarted = true;
      cleanup.stopOnSignal();
      if (tailscalePorts.hasPending()) {
        void tailscalePorts
          .closeAll([], 1500)
          .catch(() => {})
          .finally(() => process.exit(0));
        return;
      }
      process.exit(0);
    });
  }

  const serve = {
    port: PORT,
    idleTimeout: 255,
    async fetch(req, server) {
      server.timeout(req, 0);
      const host = req.headers.get("host");
      if (!isKnownHost(host, () => film.hosts) || fromElsewhere(req, host))
        return new Response(null, { status: 403 });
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
    cleanup.stopOnBindError();
    const busy = err?.code === "EADDRINUSE" || /address already in use/i.test(err?.message ?? "");
    console.error(
      busy
        ? `port ${PORT} is already in use: stop the other process or change the studio port in package.json`
        : `studio could not listen on port ${PORT}: ${err?.message ?? err}`,
    );
    process.exit(1);
  }
  // The browser tries localhost's IPv6 address first, and on Windows a refused one costs ~300 ms per new connection
  try {
    servers.push(Bun.serve({ ...serve, hostname: "::1" }));
  } catch (err) {
    const code = err?.code;
    if (code !== "EADDRINUSE" && code !== "EAFNOSUPPORT" && code !== "EADDRNOTAVAIL") {
      console.warn(`studio could not bind IPv6 ::1:${PORT}: ${err?.message ?? err}`);
    }
  }
  console.log(`live at http://localhost:${PORT}`);
  const baseStudioInfo = {
    port: PORT,
    project: film.PROJECT,
    pid: process.pid,
  };
  await writeStudioInfo(studioJsonPath, baseStudioInfo);
  if (LAN)
    for (const nets of Object.values(networkInterfaces()))
      for (const n of nets)
        if (n.family === "IPv4" && !n.internal)
          console.log(
            `no password: anyone on this network can open http://${n.address}:${PORT} and change the notes. tailscale serve is the safe way to a phone`,
          );
  setTimeout(() => {
    if (cleanup.isStopped()) return;
    try {
      voicePlayground.resumeDubbingObservations();
    } catch (error) {
      console.warn("Dubbing observation recovery:", error.message);
    }
    cleanup.setSoundKitUnwatch(soundKit.watch(() => send("sound-kit")));
    film.start();
    setTimeout(async () => {
      const warmHeaders = { "accept-encoding": "br" };
      for (const path of [
        "/api/notes",
        "/api/timing",
        "/api/shots",
        "/api/cam",
        "/api/text",
        "/api/keys",
        "/api/voice",
        "/api/openfilm",
        "/api/favorites",
        "/api/sound?used=1",
        "/api/film.json",
        "/api/sound?library=1",
        "/api/cli/catalog",
        "/api/sound-kit",
      ]) {
        if (cleanup.isStopped()) return;
        try {
          await api.request(path, { headers: warmHeaders });
        } catch {}
        await new Promise((done) => setImmediate(done));
      }
    }, 10);
    const watchLessons = (store, scope, label) =>
      store.watch((paths) => {
        send("lessons");
        const keys = paths.map((p) => `${scope}:${p}`);
        activity.add({
          say:
            paths.length === 1
              ? `Changed the ${label} lesson ${paths[0]}`
              : `Changed ${paths.length} ${label} lessons: ${paths.slice(0, 4).join(", ")}${paths.length > 4 ? ", …" : ""}`,
          lessons: keys.slice(0, 20),
        });
      });
    cleanup.addLessonUnwatch(watchLessons(projectLessons, "film", "film"));
    if (resolve(projectLessons.dir) !== resolve(globalLessons.dir))
      cleanup.addLessonUnwatch(watchLessons(globalLessons, "all", "global"));
    void preTailscaleStatusPromise
      .then((status) =>
        tailscaleLink(film, PORT, status, {
          isStopped: () => cleanup.isStopped(),
          onOpen: (httpsPort) => tailscalePorts.onOpen(httpsPort),
          onOpenStart: () => tailscalePorts.beginOpen(),
          closeRouteFn: (httpsPort, timeout) => tailscalePorts.closePort(httpsPort, timeout),
        }),
      )
      .catch(() => ({ links: [], openedPorts: [] }))
      .then(async ({ links, openedPorts }) => {
        if (cleanup.isStopped()) {
          await tailscalePorts.closeAll(openedPorts, 1500);
          return;
        }
        for (const p of openedPorts) tailscalePorts.onOpen(p);
        if (cleanup.isStopped()) {
          await tailscalePorts.closeAll(openedPorts, 1500);
          return;
        }
        const recordedPorts = [...tailscalePorts.ports];
        try {
          await writeStudioInfo(studioJsonPath, {
            ...baseStudioInfo,
            tailscale: links,
            ...(recordedPorts.length ? { openedTailscalePorts: recordedPorts } : {}),
          });
        } catch {}
      });
  }, 40);
}

if (import.meta.main) {
  await main();
}
