import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CACHE_DIR_NAME = ".chrome-cache";
export const SHARED_CACHE_DIR_NAME = "live-studio-chrome-cache";
export const DEFAULT_MAX_SLOTS = 8;
export const DEFAULT_KEEP_SLOTS = 2;
export const DEFAULT_GPU_DISK_CACHE_SIZE_KB = 131072;
const STALE_PARSE_GRACE_MS = 5000;
const CONTENDED_CODES = new Set(["EEXIST", "EPERM", "EBUSY"]);
const RETRYABLE_RM_CODES = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);
const SLOT_DIR_RE = /^slot-(\d+)$/;
const EPHEMERAL_CHROME_DIR_RE = /^(?:live_render|live_chrome_cache)_(\d+)_/;

const sleepSyncMs = (ms) => {
  if (ms <= 0) return;
  if (typeof Bun !== "undefined" && typeof Bun.sleepSync === "function") {
    Bun.sleepSync(ms);
    return;
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {}
};

export const removeDirRetry = (
  targetPath,
  { attempts = 4, delayMs = 40, remove = rmSync, sleep = sleepSyncMs } = {},
) => {
  if (!targetPath) return true;
  for (let i = 0; i < attempts; i++) {
    try {
      remove(targetPath, { recursive: true, force: true });
      return true;
    } catch (err) {
      if (err?.code === "ENOENT") return true;
      if (!RETRYABLE_RM_CODES.has(err?.code) || i === attempts - 1) return false;
      sleep(delayMs);
    }
  }
  return false;
};

export const defaultChromeCacheRoot = (env = process.env, tempDir = tmpdir()) => {
  const configured = typeof env?.LIVE_CHROME_CACHE_DIR === "string" ? env.LIVE_CHROME_CACHE_DIR.trim() : "";
  // SwiftShader renders skip the GPU lock, so a shared pool would push the GPU render behind them off a kept slot and compile cold
  const pool = env?.LIVE_CHROME_SWIFTSHADER === "1" ? `${SHARED_CACHE_DIR_NAME}-swiftshader` : SHARED_CACHE_DIR_NAME;
  return configured || join(tempDir, pool);
};

export const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
};

export const sweepStaleEphemeralChromeDirs = (
  tempDir = tmpdir(),
  { isAlive = isPidAlive, attempts = 3, delayMs = 30, remove = rmSync, sleep = sleepSyncMs } = {},
) => {
  const removed = [];
  if (!tempDir) return removed;
  let items;
  try {
    items = readdirSync(tempDir, { withFileTypes: true });
  } catch {
    return removed;
  }
  for (const item of items) {
    if (!item.isDirectory()) continue;
    const match = EPHEMERAL_CHROME_DIR_RE.exec(item.name);
    if (!match) continue;
    const ownerPid = Number(match[1]);
    if (!Number.isInteger(ownerPid) || ownerPid <= 0 || isAlive(ownerPid)) continue;
    if (removeDirRetry(join(tempDir, item.name), { attempts, delayMs, remove, sleep })) {
      removed.push(item.name);
    }
  }
  return removed;
};

export const inspectLock = (
  lockPath,
  isAlive = isPidAlive,
  now = () => Date.now(),
  staleGraceMs = STALE_PARSE_GRACE_MS,
) => {
  let raw;
  try {
    raw = readFileSync(lockPath, "utf8");
  } catch (err) {
    return err?.code === "ENOENT" ? "missing" : "live";
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof parsed.pid === "number")
      return isAlive(parsed.pid) ? "live" : "stale";
  } catch {}
  try {
    return now() - statSync(lockPath).mtimeMs > staleGraceMs ? "stale" : "live";
  } catch (err) {
    return err?.code === "ENOENT" ? "missing" : "live";
  }
};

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

const isOwnedLock = (lockPath, token) => {
  try {
    const current = JSON.parse(readFileSync(lockPath, "utf8"));
    return current?.token === token;
  } catch {
    return false;
  }
};

const releaseOwnedLock = (lockPath, token) => {
  if (!isOwnedLock(lockPath, token)) return;
  try {
    unlinkSync(lockPath);
  } catch {}
};

const tryAcquireSlotLock = (lockPath, payload, token, isAlive, now, staleGraceMs) => {
  let attempt = tryCreateLock(lockPath, payload);
  if (!attempt.ok && attempt.code === "EEXIST") {
    const state = inspectLock(lockPath, isAlive, now, staleGraceMs);
    if (state === "missing") {
      attempt = tryCreateLock(lockPath, payload);
    } else if (state === "stale") {
      const reclaimPath = `${lockPath}.reclaim`;
      if (acquireReclaimGuard(reclaimPath, payload, token, now, staleGraceMs)) {
        try {
          const rechecked = inspectLock(lockPath, isAlive, now, staleGraceMs);
          if (rechecked === "stale") {
            try {
              unlinkSync(lockPath);
            } catch (err) {
              if (err?.code !== "ENOENT") return attempt;
            }
            attempt = tryCreateLock(lockPath, payload);
          } else if (rechecked === "missing") {
            attempt = tryCreateLock(lockPath, payload);
          }
        } finally {
          releaseOwnedLock(reclaimPath, token);
        }
      }
    }
  }
  return attempt;
};

export const pruneOverflowChromeSlots = (
  cacheRoot,
  {
    keepSlots = DEFAULT_KEEP_SLOTS,
    pid = process.pid,
    isAlive = isPidAlive,
    now = () => Date.now(),
    staleGraceMs = STALE_PARSE_GRACE_MS,
  } = {},
) => {
  const removed = [];
  if (!cacheRoot) return removed;
  let items;
  try {
    items = readdirSync(cacheRoot, { withFileTypes: true });
  } catch {
    return removed;
  }
  for (const item of items) {
    if (!item.isDirectory()) continue;
    const match = SLOT_DIR_RE.exec(item.name);
    if (!match) continue;
    const slotNum = Number(match[1]);
    if (slotNum < keepSlots) continue;
    const lockPath = join(cacheRoot, `slot-${slotNum}.lock`);
    const token = randomUUID();
    const payload = JSON.stringify({
      pid,
      startedAt: new Date(now()).toISOString(),
      token,
    });
    const attempt = tryAcquireSlotLock(lockPath, payload, token, isAlive, now, staleGraceMs);
    if (!attempt.ok) continue;
    try {
      if (removeDirRetry(join(cacheRoot, item.name))) removed.push(item.name);
    } finally {
      releaseOwnedLock(lockPath, token);
    }
  }
  return removed;
};

const acquireReclaimGuard = (reclaimPath, payload, token, now, staleGraceMs) => {
  const first = tryCreateLock(reclaimPath, payload);
  if (first.ok) return true;
  if (first.code !== "EEXIST") return false;
  let expired = false;
  try {
    expired = now() - statSync(reclaimPath).mtimeMs > staleGraceMs;
  } catch (err) {
    if (err?.code === "ENOENT") return tryCreateLock(reclaimPath, payload).ok;
    return false;
  }
  if (!expired) return false;
  const claimed = `${reclaimPath}.expired.${token}`;
  try {
    renameSync(reclaimPath, claimed);
  } catch (err) {
    if (err?.code !== "ENOENT") return false;
  }
  try {
    unlinkSync(claimed);
  } catch {}
  return tryCreateLock(reclaimPath, payload).ok;
};

export function acquireChromeProfile(
  rendersDir,
  {
    fresh = false,
    maxSlots = DEFAULT_MAX_SLOTS,
    keepSlots = DEFAULT_KEEP_SLOTS,
    cacheRoot: explicitCacheRoot = null,
    pid = process.pid,
    isAlive = isPidAlive,
    tempDir = tmpdir(),
    now = () => Date.now(),
    staleGraceMs = STALE_PARSE_GRACE_MS,
  } = {},
) {
  const sweepDeadEphemerals = () =>
    sweepStaleEphemeralChromeDirs(tempDir, {
      isAlive: (ownerPid) => ownerPid === pid || isAlive(ownerPid),
    });
  const makeDiskCacheDir = () => {
    try {
      return mkdtempSync(join(tempDir, `live_chrome_cache_${pid}_`));
    } catch {
      return null;
    }
  };
  const cleanupDiskCache = (cacheDir) => {
    if (!cacheDir) return;
    removeDirRetry(cacheDir);
  };

  const makeEphemeral = () => {
    const dir = mkdtempSync(join(tempDir, `live_render_${pid}_`));
    const diskCacheDir = makeDiskCacheDir();
    sweepDeadEphemerals();
    let released = false;
    return {
      dir,
      diskCacheDir,
      slot: null,
      persistent: false,
      lockPath: null,
      release() {
        if (released) return;
        released = true;
        cleanupDiskCache(diskCacheDir);
        removeDirRetry(dir);
        sweepDeadEphemerals();
      },
    };
  };

  const cacheRoot = explicitCacheRoot ?? (rendersDir ? join(rendersDir, CACHE_DIR_NAME) : null);
  if (fresh || !cacheRoot) return makeEphemeral();

  try {
    mkdirSync(cacheRoot, { recursive: true });
  } catch {
    return makeEphemeral();
  }

  for (let slot = 0; slot < maxSlots; slot++) {
    const lockPath = join(cacheRoot, `slot-${slot}.lock`);
    const dir = join(cacheRoot, `slot-${slot}`);
    const token = randomUUID();
    const payload = JSON.stringify({
      pid,
      startedAt: new Date(now()).toISOString(),
      token,
    });

    const attempt = tryAcquireSlotLock(lockPath, payload, token, isAlive, now, staleGraceMs);

    if (!attempt.ok) {
      if (CONTENDED_CODES.has(attempt.code)) continue;
      return makeEphemeral();
    }

    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      releaseOwnedLock(lockPath, token);
      return makeEphemeral();
    }

    const diskCacheDir = makeDiskCacheDir();
    sweepDeadEphemerals();
    let released = false;
    return {
      dir,
      diskCacheDir,
      slot,
      persistent: true,
      lockPath,
      release() {
        if (released) return;
        released = true;
        cleanupDiskCache(diskCacheDir);
        if (slot >= keepSlots && isOwnedLock(lockPath, token)) {
          removeDirRetry(dir);
        }
        releaseOwnedLock(lockPath, token);
        pruneOverflowChromeSlots(cacheRoot, { keepSlots, pid, isAlive, now, staleGraceMs });
        sweepDeadEphemerals();
      },
    };
  }

  return makeEphemeral();
}
