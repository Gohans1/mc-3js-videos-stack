import { execFileSync, spawn, spawnSync } from "node:child_process";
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
import { buildPage } from "./page.mjs";
import { openRoute, runTailscale, waitForTailscaleInfo } from "./tailscale-route.mjs";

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

export const tailscaleHostsForPort = (raw, port) => {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  const web = parsed?.Web;
  if (!web || typeof web !== "object") return [];
  return Object.entries(web)
    .filter(([, w]) =>
      Object.values(w?.Handlers ?? {}).some(
        (h) =>
          /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)\/?$/i.exec(h?.Proxy ?? "")?.[2] ===
          String(port),
      ),
    )
    .map(([host]) => host);
};

export const isKnownHost = (host, hosts = []) => {
  const n = (host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (n === "localhost" || n === "[::1]" || /^\d+\.\d+\.\d+\.\d+$/.test(n)) return true;
  const allowed = typeof hosts === "function" ? hosts() : hosts;
  return allowed.includes(n);
};

const splitCmdline = (cmdline) => {
  const args = [];
  let cur = "";
  let inQuotes = false;
  let inToken = false;
  for (let i = 0; i < cmdline.length; i += 1) {
    const ch = cmdline[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      inToken = true;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (inToken) {
        args.push(cur);
        cur = "";
        inToken = false;
      }
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (inQuotes) return null;
  if (inToken) args.push(cur);
  return args;
};

export const isStudioProcessCmdline = (cmdline, expectedPort) => {
  let tokens;
  if (Array.isArray(cmdline)) {
    if (!cmdline.every((t) => typeof t === "string")) return false;
    tokens = cmdline;
  } else if (typeof cmdline === "string" && cmdline.trim()) {
    tokens = splitCmdline(cmdline);
  } else {
    return false;
  }
  if (!tokens || tokens.length < 2) return false;
  const exe = tokens[0].replace(/^.*[\\/]/, "").toLowerCase();
  if (exe !== "bun" && exe !== "bun.exe") return false;
  const scriptIdx = tokens[1].toLowerCase() === "run" ? 2 : 1;
  const script = tokens[scriptIdx];
  if (!script || script.replace(/^.*[\\/]/, "").toLowerCase() !== "live.mjs") return false;
  const rest = tokens.slice(scriptIdx + 1);
  const portArg = /^\d+$/.test(rest[0] ?? "") ? rest[0] : undefined;
  const flags = portArg ? rest.slice(1) : rest;
  if (flags.some((a) => a !== "--lan")) return false;
  const actualPort = portArg ? Number(portArg) || 4321 : 4321;
  if (Number.isInteger(expectedPort)) return actualPort === expectedPort;
  return true;
};

const readProcessCmdline = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return { ok: true, cmdline: null };
  if (process.platform === "win32") {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
    if (r.error || r.status !== 0) return { ok: false, cmdline: null };
    const line = (r.stdout ?? "").trim();
    return { ok: true, cmdline: line || null };
  }
  if (process.platform === "linux") {
    try {
      const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (!raw) return { ok: true, cmdline: null };
      const argv = (raw.endsWith("\0") ? raw.slice(0, -1) : raw).split("\0");
      return { ok: true, cmdline: argv.length ? argv : null };
    } catch (e) {
      if (e?.code === "ENOENT" || e?.code === "ESRCH") return { ok: true, cmdline: null };
      return { ok: false, cmdline: null };
    }
  }
  const r = spawnSync("ps", ["-p", String(pid), "-o", "args="], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (r.error) return { ok: false, cmdline: null };
  const line = (r.stdout ?? "").trim();
  return { ok: true, cmdline: r.status === 0 && line ? line : null };
};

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
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {}
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  const hardEnd = Date.now() + 2000;
  while (Date.now() < hardEnd) {
    if (!isPidAlive(pid)) return true;
    await sleep(50);
  }
  return !isPidAlive(pid);
};

async function tailscaleLink(film, port) {
  const out = await runTailscale(["serve", "status", "--json"], 3000);
  let parsed = null;
  let web = null;
  if (out !== null) {
    try {
      parsed = JSON.parse(out);
      web = parsed?.Web ?? {};
    } catch {}
  }
  if (!web) {
    console.log(
      "Tailscale is not answering: start the Tailscale app (often not running after a reboot); its links come back with it",
    );
    return [];
  }
  let mine = tailscaleHostsForPort(parsed, port);
  if (!mine.length) mine = tailscaleHostsForPort(await openRoute(port, parsed), port);
  if (!mine.length) {
    console.log(
      `no Tailscale link to port ${port}: tailscale serve --bg --https=<a free port> http://127.0.0.1:${port}`,
    );
    return [];
  }
  const links = [];
  for (const host of mine) {
    const name = host.replace(/:\d+$/, "").toLowerCase();
    film.allowHost(name);
    const url = `https://${host}`;
    links.push(url);
    console.log(`creator's link: ${url}`);
  }
  return links;
}

async function runStatus(project, studioJson, studioLog) {
  const info = readStudioInfo(studioJson);
  const running =
    info &&
    sameProjectPath(info.project, project) &&
    Number.isInteger(info.port) &&
    (!Number.isInteger(info.pid) || isPidAlive(info.pid)) &&
    (await probeStudio(info.port, project)).ok;
  if (!running) {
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
  if (!isPidAlive(info.pid)) {
    if (readStudioInfo(studioJson)?.pid === info.pid) rmSync(studioJson, { force: true });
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
    if (readStudioInfo(studioJson)?.pid === info.pid) rmSync(studioJson, { force: true });
    console.log(`studio is not running (cleared stale pid ${info.pid})`);
    process.exit(0);
  }
  if (!isStudioProcessCmdline(proc.cmdline, info.port)) {
    if (!probe.ok) {
      if (readStudioInfo(studioJson)?.pid === info.pid) rmSync(studioJson, { force: true });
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
  if (readStudioInfo(studioJson)?.pid === child.pid) rmSync(studioJson, { force: true });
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
  cliArgs(HELP, ["--lan", "--detach", "--stop", "--status"], 0, argv);
  const PORT = Number(portArg) || 4321;
  const LAN = argv.includes("--lan");
  const DETACH = argv.includes("--detach");
  const STOP = argv.includes("--stop");
  const STATUS = argv.includes("--status");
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
    if (STATUS) return runStatus(PROJECT, studioJson, studioLog);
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
    for (const page of events) page.writeSSE({ event, data: String(data) });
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
      existing.port !== PORT &&
      (!Number.isInteger(existing.pid) || isPidAlive(existing.pid)) &&
      (await probeStudio(existing.port, film.PROJECT)).ok
    ) {
      console.error(
        `this film's studio already runs at http://localhost:${existing.port}: use that one, or stop it first`,
      );
      process.exit(1);
    }
  } catch {}

  let broken = false;
  let stopped = false;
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
    try {
      return !!origin && new URL(origin).host !== host;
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
  let stopSoundKitWatch = () => {};
  const stopCli = () => {
    stopped = true;
    stopSoundKitWatch();
    cliRunner.stopActive();
    void page.close();
  };
  process.once("exit", () => {
    stopCli();
    cleanStudioFile();
  });
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      stopCli();
      film.stop();
      cleanStudioFile();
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
  Bun.serve({ ...serve, hostname: LAN ? "0.0.0.0" : "127.0.0.1" });
  // The browser tries localhost's IPv6 address first, and on Windows a refused one costs ~300 ms per new connection
  try {
    Bun.serve({ ...serve, hostname: "::1" });
  } catch {}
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
    if (stopped) return;
    try {
      voicePlayground.resumeDubbingObservations();
    } catch (error) {
      console.warn("Dubbing observation recovery:", error.message);
    }
    stopSoundKitWatch = soundKit.watch(() => send("sound-kit"));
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
        if (stopped) return;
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
    watchLessons(projectLessons, "film", "film");
    if (resolve(projectLessons.dir) !== resolve(globalLessons.dir))
      watchLessons(globalLessons, "all", "global");
    void tailscaleLink(film, PORT)
      .catch(() => [])
      .then(async (tailscale) => {
        if (stopped) return;
        try {
          await writeStudioInfo(studioJsonPath, { ...baseStudioInfo, tailscale });
        } catch {}
      });
  }, 40);
}

if (import.meta.main) {
  await main();
}
