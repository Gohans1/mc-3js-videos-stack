import { type Dirent, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CHROME_HYGIENE_ARGV = [
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-features=OptimizationHints,OptimizationGuideModelDownloading",
  "--disk-cache-size=1",
  "--media-cache-size=1",
] as const;

const DEFAULT_LEGACY_MAX_AGE_MS = 15 * 60 * 1000;
export const DEFAULT_PID_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const DEFAULT_REMOVE_DELAYS_MS = [80, 120, 160, 200, 240, 240, 240, 240, 240] as const;
const FLUSH_REMOVE_DELAYS_MS = [25, 50, 75, 100] as const;
const TRANSIENT_REMOVE_CODES = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EACCES"]);
const MAX_PENDING_REMOVALS = 64;
const processProfiles = new Map<string, string>();
const pendingRemovals = new Set<string>();
let exitCleanupRegistered = false;

export interface SweepWebViewProfilesOptions {
  tempDir?: string;
  isAlive?: (pid: number) => boolean;
  legacyMaxAgeMs?: number;
  pidMaxAgeMs?: number;
  now?: () => number;
}

export interface CreateWebViewProfileOptions extends SweepWebViewProfilesOptions {
  pid?: number;
  reuse?: boolean;
}

export interface RemoveProfileDirOptions {
  sleepSync?: (ms: number) => void;
  removeFn?: (target: string) => void;
  maxAttempts?: number;
  retryDelaysMs?: readonly number[];
  retryDelayMs?: number;
}

export type FlushPendingProfileRemovalsOptions = RemoveProfileDirOptions;

const defaultSleepSync =
  typeof Bun !== "undefined" &&
  typeof (Bun as { sleepSync?: (ms: number) => void }).sleepSync === "function"
    ? (ms: number) => (Bun as unknown as { sleepSync: (n: number) => void }).sleepSync(ms)
    : (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function registerProfileExitCleanup(): void {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  process.on("exit", flushPendingProfileRemovals);
}

function normalizePrefix(prefix: string): string {
  const trimmed = prefix.replace(/-+$/, "");
  return trimmed ? `${trimmed}-` : "";
}

function forgetCachedProfile(dir: string): void {
  for (const [key, cached] of processProfiles) {
    if (cached === dir) processProfiles.delete(key);
  }
}

function tryRemoveDirWithRetries(
  dir: string,
  opts: RemoveProfileDirOptions,
  defaultDelays: readonly number[],
): boolean {
  const pause = opts.sleepSync ?? defaultSleepSync;
  const customRemove = opts.removeFn;
  const remove =
    customRemove ?? ((target: string) => rmSync(target, { recursive: true, force: true }));
  const customDelays = opts.retryDelaysMs;
  const attempts = customDelays
    ? Math.max(1, customDelays.length + 1)
    : Math.max(1, opts.maxAttempts ?? defaultDelays.length + 1);
  const delayAt = (attempt: number): number => {
    if (customDelays) return customDelays[Math.min(attempt, customDelays.length - 1)] ?? 0;
    if (opts.retryDelayMs !== undefined) return opts.retryDelayMs;
    return defaultDelays[Math.min(attempt, defaultDelays.length - 1)] ?? defaultDelays.at(-1) ?? 0;
  };

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      remove(dir);
      forgetCachedProfile(dir);
      pendingRemovals.delete(dir);
      return true;
    } catch (err) {
      if (!customRemove && !existsSync(dir)) {
        forgetCachedProfile(dir);
        pendingRemovals.delete(dir);
        return true;
      }
      const code = (err as { code?: string } | null)?.code;
      if (code && !TRANSIENT_REMOVE_CODES.has(code)) break;
      if (attempt === attempts - 1) break;
      const waitMs = delayAt(attempt);
      if (waitMs > 0) pause(waitMs);
    }
  }
  return false;
}

export function flushPendingProfileRemovals(
  codeOrOpts?: number | FlushPendingProfileRemovalsOptions,
): void {
  const opts: FlushPendingProfileRemovalsOptions =
    typeof codeOrOpts === "object" && codeOrOpts !== null ? codeOrOpts : {};
  for (const dir of pendingRemovals) {
    tryRemoveDirWithRetries(dir, opts, FLUSH_REMOVE_DELAYS_MS);
  }
}

export function getPendingProfileRemovals(): string[] {
  return [...pendingRemovals];
}

function registerPendingRemoval(dir: string): void {
  if (!dir) return;
  if (pendingRemovals.has(dir)) {
    pendingRemovals.delete(dir);
  } else if (pendingRemovals.size >= MAX_PENDING_REMOVALS) {
    for (const candidate of pendingRemovals) {
      if (!existsSync(candidate)) {
        forgetCachedProfile(candidate);
        pendingRemovals.delete(candidate);
      }
    }
    while (pendingRemovals.size >= MAX_PENDING_REMOVALS) {
      const oldest = pendingRemovals.values().next().value;
      if (oldest === undefined) break;
      pendingRemovals.delete(oldest);
    }
  }
  pendingRemovals.add(dir);
  registerProfileExitCleanup();
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string } | null)?.code === "EPERM";
  }
}

export function isPidProfileStale(
  fullPath: string,
  pid: number,
  opts: Pick<SweepWebViewProfilesOptions, "isAlive" | "pidMaxAgeMs" | "now"> = {},
): boolean {
  const isAlive = opts.isAlive ?? isPidAlive;
  if (!isAlive(pid)) return true;
  if (pid === process.pid) return false;
  const pidMaxAgeMs = opts.pidMaxAgeMs ?? DEFAULT_PID_MAX_AGE_MS;
  const now = opts.now ?? Date.now;
  try {
    return now() - statSync(fullPath).mtimeMs > pidMaxAgeMs;
  } catch {
    return false;
  }
}

export function sweepStaleWebViewProfiles(
  prefix: string,
  opts: SweepWebViewProfilesOptions = {},
): number {
  const norm = normalizePrefix(prefix);
  if (!norm) return 0;
  const dir = opts.tempDir ?? tmpdir();
  const isAlive = opts.isAlive ?? isPidAlive;
  const legacyMaxAgeMs = opts.legacyMaxAgeMs ?? DEFAULT_LEGACY_MAX_AGE_MS;
  const pidMaxAgeMs = opts.pidMaxAgeMs ?? DEFAULT_PID_MAX_AGE_MS;
  const now = opts.now ?? Date.now;

  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(norm)) continue;
    const rest = entry.name.slice(norm.length);
    const pidMatch = /^(\d+)-/.exec(rest);
    const fullPath = join(dir, entry.name);
    if (pidMatch) {
      const pid = Number(pidMatch[1]);
      if (!isPidProfileStale(fullPath, pid, { isAlive, pidMaxAgeMs, now })) continue;
      try {
        rmSync(fullPath, { recursive: true, force: true });
        forgetCachedProfile(fullPath);
        pendingRemovals.delete(fullPath);
        removed++;
      } catch {}
      continue;
    }
    try {
      const ageMs = now() - statSync(fullPath).mtimeMs;
      if (ageMs <= legacyMaxAgeMs) continue;
      rmSync(fullPath, { recursive: true, force: true });
      forgetCachedProfile(fullPath);
      pendingRemovals.delete(fullPath);
      removed++;
    } catch {}
  }
  return removed;
}

export function createWebViewProfile(
  prefix: string,
  opts: CreateWebViewProfileOptions = {},
): string {
  registerProfileExitCleanup();
  const norm = normalizePrefix(prefix);
  const tempDir = opts.tempDir ?? tmpdir();
  const pid = opts.pid ?? process.pid;
  sweepStaleWebViewProfiles(norm, opts);
  const cacheKey = `${tempDir}\0${norm}\0${pid}`;
  if (opts.reuse !== false) {
    const existing = processProfiles.get(cacheKey);
    if (existing && existsSync(existing)) return existing;
  }
  const dir = mkdtempSync(join(tempDir, `${norm}${pid}-`));
  if (opts.reuse !== false) processProfiles.set(cacheKey, dir);
  return dir;
}

export function removeProfileDir(
  dir: string,
  sleepSyncOrOpts?: ((ms: number) => void) | RemoveProfileDirOptions,
  removeFn?: (target: string) => void,
  extraOpts?: RemoveProfileDirOptions,
): boolean {
  const opts: RemoveProfileDirOptions =
    typeof sleepSyncOrOpts === "object" && sleepSyncOrOpts !== null
      ? sleepSyncOrOpts
      : { ...extraOpts, sleepSync: sleepSyncOrOpts, removeFn };
  if (tryRemoveDirWithRetries(dir, opts, DEFAULT_REMOVE_DELAYS_MS)) return true;
  registerPendingRemoval(dir);
  return false;
}
