import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { readProcessUsage } from "./kill-process.mjs";
import { renameWithRetrySync } from "./safe-fs.mjs";
import { userCacheDir } from "./user-cache.mjs";

export const DEFAULT_STALE_MS = 30 * 60_000;
export const DEFAULT_TIMEOUT_MS = 6 * 60 * 60_000;
export const DEFAULT_VRAM_TIMEOUT_MS = 30 * 60_000;
export const DEFAULT_POLL_MS = 500;
export const DEFAULT_FROZEN_MS = 60_000;
const DEFAULT_HEARTBEAT_MS = 60_000;
const LIVE_WAITER_MIN_CYCLES_PER_MS = 170;
const DEFAULT_PARSE_GRACE_MS = 200;
const DEFAULT_REAP_STALE_MS = 15_000;
const BYPASS_ONLY_WHEN_IDLE =
  "Bypassing the lock (--no-gpu-lock, LIVE_NO_GPU_LOCK=1) makes both renders share the GPU and can hang them: only when nothing else is rendering";
let nextTicketSeq = 0;

export const resolveGpuLockTimeoutMs = ({ env = process.env } = {}) => {
  const envMs = Number(env?.LIVE_GPU_LOCK_TIMEOUT_MS);
  return Number.isFinite(envMs) && envMs > 0 ? envMs : DEFAULT_TIMEOUT_MS;
};

export const formatWait = (ms) =>
  ms < 90_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`;

export const defaultGpuLockPath = () =>
  process.env.LIVE_GPU_LOCK || join(userCacheDir(), "gohans-gpu-render.lock");

export const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

const PID_REUSE_DRIFT_MS = 5_000;

export const currentProcessStartMs = (nowMs = Date.now()) =>
  Math.round(nowMs - process.uptime() * 1000);

const isReusedPid = (usage, writtenMs) =>
  Number.isFinite(writtenMs) &&
  Number.isFinite(usage?.startedMs) &&
  usage.startedMs - writtenMs > PID_REUSE_DRIFT_MS;

export const runHelper = (cmd, args, timeoutMs = 5000) =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child;
    try {
      child = spawn(cmd, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      resolve(null);
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
        child.stdout?.destroy();
        child.unref();
      } catch {}
      finish(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code === 0 ? out : null));
  });

export const queryFreeVramMb = async () => {
  const out = await runHelper("nvidia-smi", [
    "--query-gpu=memory.free",
    "--format=csv,noheader,nounits",
  ]);
  if (!out) return null;
  const values = out
    .trim()
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((val) => Number.isFinite(val) && val >= 0);
  return values.length ? Math.max(...values) : null;
};

const HEAVY_GPU_PROC_RE = /(?:chrome-headless-shell|chrome|python|blender|ba-daemon|ffmpeg|bun|node)/i;

export const parseNvidiaSmiProcesses = (raw) => {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const out = [];
  for (const line of raw.trim().split(/\r?\n/)) {
    const parts = line.split(",").map((s) => s.trim());
    if (parts.length < 2) continue;
    const pid = Number(parts[0]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const rawName = parts[1] ?? "";
    const name = rawName.split(/[\\/]/).pop() || rawName;
    const mem = Number(parts[2]);
    const usedMb = Number.isFinite(mem) && mem >= 0 ? mem : null;
    out.push({ pid, name, usedMb });
  }
  out.sort((a, b) => {
    if (a.usedMb !== null && b.usedMb !== null && b.usedMb !== a.usedMb) return b.usedMb - a.usedMb;
    if (a.usedMb !== null && b.usedMb === null) return -1;
    if (a.usedMb === null && b.usedMb !== null) return 1;
    const aHeavy = HEAVY_GPU_PROC_RE.test(a.name) ? 1 : 0;
    const bHeavy = HEAVY_GPU_PROC_RE.test(b.name) ? 1 : 0;
    if (bHeavy !== aHeavy) return bHeavy - aHeavy;
    return a.pid - b.pid;
  });
  return out;
};

const parseGpuMemoryCsv = (raw) => {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let best = null;
  for (const line of raw.trim().split(/\r?\n/)) {
    const [total, used, free] = line.split(",").map((s) => Number(s.trim()));
    if ([total, used, free].every((v) => Number.isFinite(v) && v >= 0)) {
      if (!best || free > best.freeMb) best = { totalMb: total, usedMb: used, freeMb: free };
    }
  }
  return best;
};

export const queryGpuTelemetryAsync = async ({ includeProcesses = false, timeoutMs = 5000 } = {}) => {
  const memOut = await runHelper(
    "nvidia-smi",
    ["--query-gpu=memory.total,memory.used,memory.free", "--format=csv,noheader,nounits"],
    timeoutMs,
  );
  const best = parseGpuMemoryCsv(memOut);
  if (!best) return null;
  let topProcs = [];
  if (includeProcesses) {
    const procsOut = await runHelper(
      "nvidia-smi",
      ["--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader,nounits"],
      timeoutMs,
    );
    if (procsOut) topProcs = parseNvidiaSmiProcesses(procsOut);
  }
  return { ...best, topProcs };
};

export const createAsyncVramSampler = ({
  enabled = true,
  minIntervalMs = 5000,
  query = queryGpuTelemetryAsync,
  now = () => Date.now(),
} = {}) => {
  let totalMb = null;
  let peakUsedMb = null;
  let lastFreeMb = null;
  let lastSampleAt = -Infinity;
  let inFlight = null;

  const startProbe = () => {
    lastSampleAt = now();
    let probePromise;
    try {
      probePromise = Promise.resolve(query());
    } catch {
      probePromise = Promise.resolve(null);
    }
    const run = probePromise
      .then((tel) => {
        if (tel && typeof tel.freeMb === "number") {
          totalMb = tel.totalMb;
          lastFreeMb = tel.freeMb;
          peakUsedMb = peakUsedMb === null ? tel.usedMb : Math.max(peakUsedMb, tel.usedMb);
        }
        return lastFreeMb;
      })
      .catch(() => lastFreeMb)
      .finally(() => {
        if (inFlight === run) inFlight = null;
      });
    inFlight = run;
    return run;
  };

  return {
    trigger(force = false) {
      if (!enabled) return null;
      if (inFlight) return lastFreeMb;
      if (!force && now() - lastSampleAt < minIntervalMs) return lastFreeMb;
      void startProbe();
      return lastFreeMb;
    },
    async sampleNow() {
      if (!enabled) return null;
      if (inFlight) return await inFlight;
      return await startProbe();
    },
    snapshot() {
      return {
        totalMb,
        peakUsedMb,
        freeMb: lastFreeMb,
      };
    },
    isSampling() {
      return inFlight !== null;
    },
  };
};

export const formatTopGpuProcs = (procs, max = 3) => {
  if (!Array.isArray(procs) || !procs.length) return "";
  return procs
    .slice(0, max)
    .map((p) => (p.usedMb !== null ? `${p.name}(pid ${p.pid}, ${p.usedMb} MB)` : `${p.name}(pid ${p.pid})`))
    .join(", ");
};

export const formatVramSummary = ({
  totalMb = null,
  peakUsedMb = null,
  freeMb = null,
  sceneMemory = null,
  draft = false,
  W = 0,
  H = 0,
} = {}) => {
  const parts = [];
  if (typeof peakUsedMb === "number" && typeof totalMb === "number" && totalMb > 0) {
    parts.push(`peak ${Math.round(peakUsedMb)}/${Math.round(totalMb)} MB`);
  }
  if (typeof freeMb === "number") {
    parts.push(`free ${Math.round(freeMb)} MB`);
  }
  if (sceneMemory && (typeof sceneMemory.textures === "number" || typeof sceneMemory.geometries === "number")) {
    parts.push(
      `scene ${sceneMemory.textures ?? "?"} textures / ${sceneMemory.geometries ?? "?"} geometries`,
    );
  }
  const line = parts.length ? `vram: ${parts.join(", ")}` : null;
  let warning = null;
  if (draft && typeof peakUsedMb === "number" && typeof totalMb === "number" && totalMb > 0) {
    const draftPx = W > 0 && H > 0 ? W * H : 720 * 1280;
    const finalPx = 1440 * 2560;
    const extraTargetMb = Math.max(0, ((finalPx - draftPx) * 140) / (1024 * 1024));
    const projectedMb = Math.round(peakUsedMb + extraTargetMb);
    if (projectedMb > totalMb * 0.8) {
      warning = `[VRAM WARNING] projected 1440p final usage (~${projectedMb} MB) exceeds 80% of ${Math.round(totalMb)} MB GPU VRAM`;
    }
  }
  return { line, warning };
};

const topGpuProcs = async () =>
  formatTopGpuProcs((await queryGpuTelemetryAsync({ includeProcesses: true }))?.topProcs);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const tryCreateLock = (lockPath, payload) => {
  let fd;
  try {
    fd = openSync(lockPath, "wx");
  } catch (err) {
    return { ok: false, code: err?.code ?? "ERR" };
  }
  try {
    writeSync(fd, payload);
  } catch (err) {
    try {
      closeSync(fd);
    } catch {}
    try {
      unlinkSync(lockPath);
    } catch {}
    return { ok: false, code: err?.code ?? "ERR" };
  }
  closeSync(fd);
  return { ok: true, code: null };
};

const inspectGpuLock = (
  lockPath,
  { isAlive, now, parseGraceMs, isSilent, staleMs = DEFAULT_STALE_MS, getProcessUsage = null },
) => {
  let raw;
  try {
    raw = readFileSync(lockPath, "utf8");
  } catch (err) {
    return err?.code === "ENOENT" ? { state: "missing", info: null } : { state: "pending", info: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      if (!isAlive(parsed.pid)) return { state: "stale", info: parsed };
      if (isReusedPid(getProcessUsage?.(parsed.pid), parsed.pidStartedAt)) {
        return { state: "stale", info: parsed };
      }
      if (
        typeof parsed.heartbeatAt === "number" &&
        Number.isFinite(parsed.heartbeatAt) &&
        typeof staleMs === "number" &&
        Number.isFinite(staleMs) &&
        staleMs > 0 &&
        now() - parsed.heartbeatAt > staleMs &&
        isSilent(parsed)
      ) {
        return { state: "stale", info: parsed };
      }
      return { state: "live", info: parsed };
    }
  } catch {}
  try {
    const ageMs = now() - statSync(lockPath).mtimeMs;
    return { state: ageMs > parseGraceMs ? "stale" : "pending", info: null };
  } catch (err) {
    return err?.code === "ENOENT" ? { state: "missing", info: null } : { state: "pending", info: null };
  }
};

const createStillWatch = (neededMs, maxStepMs, hasMoved) => {
  const marks = new Map();
  return {
    isStill(key, value) {
      const at = performance.now();
      let mark = marks.get(key);
      if (mark === undefined || hasMoved(mark.value, value)) {
        mark = { value, at, watchedMs: 0 };
        marks.set(key, mark);
      }
      mark.watchedMs += Math.min(at - mark.at, maxStepMs);
      mark.at = at;
      return mark.watchedMs >= neededMs;
    },
    forget: (key) => marks.delete(key),
  };
};

const createFreezeWatch = (frozenMs, maxStepMs) => {
  const running = BigInt(Math.round(frozenMs * LIVE_WAITER_MIN_CYCLES_PER_MS));
  const watch = createStillWatch(frozenMs, maxStepMs, (marked, cycles) => cycles - marked >= running);
  return (ticketPath, cycles) => {
    if (!watch.isStill(ticketPath, cycles)) return false;
    watch.forget(ticketPath);
    return true;
  };
};

const createSilenceWatch = (neededMs, maxStepMs) => {
  const watch = createStillWatch(neededMs, maxStepMs, (marked, beat) => marked !== beat);
  return ({ token, heartbeatAt }) => watch.isStill(token, heartbeatAt);
};

const inspectTicket = (
  ticketPath,
  { isAlive, now, parseGraceMs, getProcessUsage, isFrozen, onFrozen },
) => {
  let raw;
  try {
    raw = readFileSync(ticketPath, "utf8");
  } catch (err) {
    return err?.code === "ENOENT" ? "missing" : "pending";
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      if (!isAlive(parsed.pid)) return "stale";
      const usage = getProcessUsage?.(parsed.pid);
      if (!usage) return "live";
      if (isReusedPid(usage, parsed.pidStartedAt ?? parsed.startedAt)) return "stale";
      if (!isFrozen(ticketPath, usage.cycles)) return "live";
      onFrozen(parsed);
      return "stale";
    }
  } catch {}
  try {
    const ageMs = now() - statSync(ticketPath).mtimeMs;
    return ageMs > parseGraceMs ? "stale" : "pending";
  } catch (err) {
    return err?.code === "ENOENT" ? "missing" : "pending";
  }
};

const isReapStale = (reapPath, { isAlive, now }) => {
  try {
    const parsed = JSON.parse(readFileSync(reapPath, "utf8"));
    if (parsed && typeof parsed === "object" && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      if (!isAlive(parsed.pid)) return true;
      if (typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt)) {
        return now() - parsed.startedAt > DEFAULT_REAP_STALE_MS;
      }
    }
  } catch {}
  try {
    return now() - statSync(reapPath).mtimeMs > DEFAULT_REAP_STALE_MS;
  } catch {
    return false;
  }
};

const removeStaleLock = (lockPath, inspectOpts) => {
  const reapPath = `${lockPath}.reap`;
  let reapFd = -1;
  try {
    reapFd = openSync(reapPath, "wx");
  } catch (err) {
    if (err?.code === "EEXIST" && isReapStale(reapPath, inspectOpts)) {
      try {
        unlinkSync(reapPath);
      } catch {}
    }
    return false;
  }
  try {
    try {
      writeSync(reapFd, JSON.stringify({ pid: process.pid, startedAt: inspectOpts.now() }));
    } catch {}
    try {
      closeSync(reapFd);
    } catch {}
    reapFd = -1;
    if (inspectGpuLock(lockPath, inspectOpts).state !== "stale") return false;
    try {
      unlinkSync(lockPath);
      return true;
    } catch {
      return false;
    }
  } finally {
    if (reapFd >= 0) {
      try {
        closeSync(reapFd);
      } catch {}
    }
    try {
      unlinkSync(reapPath);
    } catch {}
  }
};

const createTicketFile = (queueDir, ticketName, ticketPayload) => {
  const ticketPath = join(queueDir, ticketName);
  let res = tryCreateLock(ticketPath, ticketPayload);
  if (!res.ok && res.code === "ENOENT") {
    try {
      mkdirSync(queueDir, { recursive: true });
    } catch {}
    res = tryCreateLock(ticketPath, ticketPayload);
  }
  if (!res.ok) {
    throw new Error(`GPU render lock queue failed (${res.code}) at ${ticketPath}`);
  }
  return ticketPath;
};

export async function acquireGpuRenderLock({
  film = "",
  what = "",
  command,
  queuedAt,
  lockPath,
  timeoutMs = resolveGpuLockTimeoutMs(),
  pollMs = DEFAULT_POLL_MS,
  vramTimeoutMs = DEFAULT_VRAM_TIMEOUT_MS,
  staleMs = DEFAULT_STALE_MS,
  parseGraceMs = DEFAULT_PARSE_GRACE_MS,
  minFreeVramMb = Number(process.env.LIVE_GPU_MIN_FREE_VRAM_MB) || 0,
  getFreeVramMb = queryFreeVramMb,
  getProcessUsage,
  frozenMs = DEFAULT_FROZEN_MS,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  bypass = false,
  handleSignals = true,
  log = console.error,
  isAlive = isPidAlive,
  isStopped = () => false,
  now = () => Date.now(),
} = {}) {
  if (isStopped()) {
    throw new Error("GPU render lock wait aborted");
  }
  if (bypass || process.env.LIVE_NO_GPU_LOCK === "1") {
    return { release() {}, touch() { return false; }, lockPath: null, bypassed: true, waitedMs: 0 };
  }
  const path = lockPath || defaultGpuLockPath();
  const queueDir = `${path}.queue`;
  try {
    mkdirSync(dirname(path), { recursive: true });
  } catch {}
  try {
    mkdirSync(queueDir, { recursive: true });
  } catch {}
  const token = randomUUID();
  const usageProbe =
    getProcessUsage !== undefined ? getProcessUsage : isAlive === isPidAlive ? readProcessUsage : null;
  const inspectOpts = {
    isAlive,
    now,
    parseGraceMs,
    staleMs,
    getProcessUsage: usageProbe,
    isSilent: createSilenceWatch(heartbeatMs * 2, pollMs * 2),
    isFrozen: createFreezeWatch(frozenMs, pollMs * 2),
    onFrozen: ({ pid, film, what }) =>
      log(
        `GPU queue: pid ${pid} (film ${film || "unknown"} ${what ?? ""}) has not run for ${Math.round(frozenMs / 1000)}s, so its place is skipped until it wakes; end that process if it is yours`,
      ),
  };
  const minVram = Number.isFinite(minFreeVramMb) && minFreeVramMb > 0 ? minFreeVramMb : 0;
  const askedAt = now();
  const deadline = askedAt + timeoutMs;
  let vramSince = null;
  const seq = ++nextTicketSeq;
  const turnAt = queuedAt ?? askedAt;
  const epochPart = String(Math.max(0, Math.floor(turnAt))).padStart(16, "0");
  const seqPart = String(seq).padStart(6, "0");
  const ticketName = `${epochPart}-${seqPart}-${process.pid}-${token}.ticket`;
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  const ticketPayload = JSON.stringify({
    pid: process.pid,
    pidStartedAt: usageProbe?.(process.pid)?.startedMs,
    film,
    what,
    command,
    session,
    startedAt: turnAt,
    token,
  });
  let ticketPath = createTicketFile(queueDir, ticketName, ticketPayload);
  let ticketRemoved = false;
  const removeTicket = () => {
    if (ticketRemoved) return;
    ticketRemoved = true;
    process.off("exit", removeTicket);
    try {
      unlinkSync(ticketPath);
    } catch {}
  };
  process.on("exit", removeTicket);

  let announced = false;
  let lastQueuePos = null;
  let announcedVram = false;
  let waitedFor = null;

  try {
    while (true) {
      if (isStopped()) {
        throw new Error("GPU render lock wait aborted");
      }
      let entries;
      try {
        entries = readdirSync(queueDir)
          .filter((name) => name.endsWith(".ticket"))
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      } catch (err) {
        if (err?.code === "ENOENT") {
          mkdirSync(queueDir, { recursive: true });
          ticketPath = createTicketFile(queueDir, ticketName, ticketPayload);
          continue;
        }
        throw err;
      }

      if (!entries.includes(ticketName)) {
        ticketPath = createTicketFile(queueDir, ticketName, ticketPayload);
        continue;
      }

      let headName = null;
      let liveAhead = 0;
      for (const name of entries) {
        if (name === ticketName) {
          if (headName === null) headName = name;
          break;
        }
        const candidatePath = join(queueDir, name);
        const ticketState = inspectTicket(candidatePath, inspectOpts);
        if (ticketState === "stale") {
          try {
            unlinkSync(candidatePath);
          } catch {}
          continue;
        }
        if (ticketState === "missing") continue;
        liveAhead++;
        if (headName === null) headName = name;
      }
      const myPos = liveAhead + 1;
      const myIndex = entries.indexOf(ticketName);
      const queueTotal = myPos + Math.max(0, entries.length - myIndex - 1);

      const inspected = inspectGpuLock(path, inspectOpts);
      if (liveAhead) waitedFor = `behind ${liveAhead} queued render${liveAhead === 1 ? "" : "s"}`;
      if (inspected.state === "live" && inspected.info?.pid !== process.pid) {
        const holderPid = inspected.info?.pid ?? "?";
        const holderFilm = inspected.info?.film || "unknown";
        const holderWhat = inspected.info?.what ? ` ${inspected.info.what}` : "";
        waitedFor = `held by pid ${holderPid} film ${holderFilm}${holderWhat}`;
        if (!announced || lastQueuePos !== myPos) {
          const queueTag = queueTotal > 1 ? ` [queue #${myPos}/${queueTotal}]` : "";
          const heldFor = Number.isFinite(inspected.info?.startedAt)
            ? `, held for ${formatWait(now() - inspected.info.startedAt)}`
            : "";
          const hint = announced
            ? ""
            : "; nothing renders until it is this job's turn, which can take hours: keep it running with the tool's own background option (run_in_background), never & or nohup, and a long shell timeout\nnext: bun run render status lists who is ahead";
          announced = true;
          lastQueuePos = myPos;
          log(`waiting for GPU render lock (${waitedFor})${queueTag}${heldFor}${hint}`);
        }
      }

      if (headName === ticketName) {
        if (inspected.state === "stale" && removeStaleLock(path, inspectOpts)) {
          continue;
        }
        if (inspected.state !== "live") {
          if (minVram > 0) {
            const freeMb = await getFreeVramMb();
            if (isStopped()) {
              throw new Error("GPU render lock wait aborted");
            }
            if (typeof freeMb === "number" && Number.isFinite(freeMb) && freeMb < minVram) {
              waitedFor = `${freeMb} MB of GPU memory free, ${minVram} MB required`;
              if (!announcedVram) {
                announcedVram = true;
                const procSummary = getFreeVramMb === queryFreeVramMb ? await topGpuProcs() : "";
                const holderNote = procSummary ? ` — GPU apps: ${procSummary}` : "";
                log(
                  `waiting for GPU free VRAM (${freeMb} MB free < ${minVram} MB required${holderNote})`,
                );
              }
              vramSince ??= now();
              const vramRemaining = Math.min(deadline, vramSince + vramTimeoutMs) - now();
              if (isStopped()) {
                throw new Error("GPU render lock wait aborted");
              }
              if (vramRemaining <= 0) {
                const procSummary = getFreeVramMb === queryFreeVramMb ? await topGpuProcs() : "";
                const holderNote = procSummary ? `; GPU apps: ${procSummary}` : "";
                throw new Error(
                  `timed out waiting for GPU free VRAM after ${formatWait(now() - vramSince)} (${freeMb} MB free < ${minVram} MB required${holderNote}); close what holds the memory or run again later. ${BYPASS_ONLY_WHEN_IDLE}`,
                );
              }
              await sleep(Math.min(pollMs, vramRemaining));
              continue;
            }
          }
          const lockNow = now();
          const payload = JSON.stringify({
            pid: process.pid,
            pidStartedAt:
              usageProbe?.(process.pid)?.startedMs ?? currentProcessStartMs(lockNow),
            film,
            what,
            command,
            session,
            askedAt: turnAt,
            startedAt: lockNow,
            heartbeatAt: lockNow,
            token,
          });
          const created = tryCreateLock(path, payload);
          if (created.ok) {
            removeTicket();
            break;
          }
          if (created.code !== "EEXIST" && created.code !== "EPERM" && created.code !== "EBUSY") {
            throw new Error(`GPU render lock failed (${created.code}) at ${path}`);
          }
          const after = inspectGpuLock(path, inspectOpts);
          if (after.state === "stale" && removeStaleLock(path, inspectOpts)) {
            continue;
          }
        }
      }

      const remaining = deadline - now();
      if (remaining <= 0) {
        const latest = inspectGpuLock(path, inspectOpts);
        const holderPid = latest.info?.pid ?? "?";
        const holderFilm = latest.info?.film || "unknown";
        throw new Error(
          `timed out waiting for GPU render lock after ${formatWait(timeoutMs)} in the queue (held by pid ${holderPid} film ${holderFilm}); run the same command again, or raise LIVE_GPU_LOCK_TIMEOUT_MS. ${BYPASS_ONLY_WHEN_IDLE}`,
        );
      }
      await sleep(Math.min(pollMs, remaining));
    }
  } catch (err) {
    removeTicket();
    err.waitedFor = waitedFor;
    throw err;
  }

  const waitedMs = now() - askedAt;
  let released = false;
  let beat = null;
  let toldLost = false;
  const touch = (at = now()) => {
    if (released) return false;
    let current = null;
    try {
      current = JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      if (err?.code !== "ENOENT") return false;
    }
    if (current?.token !== token) {
      if (!toldLost) {
        toldLost = true;
        const owner = current
          ? `pid ${current.pid} film ${current.film || "unknown"} holds it now`
          : "its file was removed";
        log(`GPU render lock lost: ${owner}, so another render may be drawing beside this one`);
      }
      return false;
    }
    const hbTmp = `${path}.${token}.hb`;
    try {
      writeFileSync(hbTmp, JSON.stringify({ ...current, heartbeatAt: at }));
      renameWithRetrySync(hbTmp, path, { maxRetries: 4, baseDelayMs: 15 });
      return true;
    } catch {
      try {
        unlinkSync(hbTmp);
      } catch {}
      return false;
    }
  };
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(beat);
    process.off("exit", release);
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    try {
      const current = JSON.parse(readFileSync(path, "utf8"));
      if (current?.token !== token) return;
    } catch {
      return;
    }
    try {
      unlinkSync(path);
    } catch {}
  };
  const onSigInt = () => {
    release();
    if (process.listenerCount("SIGINT") === 0) process.exit(130);
  };
  const onSigTerm = () => {
    release();
    if (process.listenerCount("SIGTERM") === 0) process.exit(143);
  };
  process.on("exit", release);
  if (handleSignals) {
    process.on("SIGINT", onSigInt);
    process.on("SIGTERM", onSigTerm);
  }

  beat = setInterval(() => touch(), heartbeatMs);
  beat.unref?.();

  return { release, touch, lockPath: path, bypassed: false, waitedMs };
}
