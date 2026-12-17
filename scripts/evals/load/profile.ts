import { type Dirent, mkdirSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CHROME_HYGIENE_ARGV,
  DEFAULT_PID_MAX_AGE_MS,
  isPidAlive,
  isPidProfileStale,
  registerProfileExitCleanup,
  removeProfileDir,
  type SweepWebViewProfilesOptions,
} from "../../webview-profile.ts";

const LOAD_EVAL_PREFIX = "load_eval_";
const DEFAULT_LEGACY_MAX_AGE_MS = 15 * 60 * 1000;

export function sweepStaleLoadEvalProfiles(opts: SweepWebViewProfilesOptions = {}): number {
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
    if (!entry.isDirectory() || !entry.name.startsWith(LOAD_EVAL_PREFIX)) continue;
    const rest = entry.name.slice(LOAD_EVAL_PREFIX.length);
    const pidMatch = /^(\d+)_/.exec(rest);
    const fullPath = join(dir, entry.name);
    if (pidMatch) {
      const pid = Number(pidMatch[1]);
      if (!isPidProfileStale(fullPath, pid, { isAlive, pidMaxAgeMs, now })) continue;
      if (removeProfileDir(fullPath, { maxAttempts: 1 })) removed++;
      continue;
    }
    try {
      const ageMs = now() - statSync(fullPath).mtimeMs;
      if (ageMs <= legacyMaxAgeMs) continue;
      if (removeProfileDir(fullPath, { maxAttempts: 1 })) removed++;
    } catch {}
  }
  return removed;
}

export function createLoadEvalProfile(
  opts: SweepWebViewProfilesOptions & { pid?: number } = {},
): string {
  registerProfileExitCleanup();
  const tempDir = opts.tempDir ?? tmpdir();
  const pid = opts.pid ?? process.pid;
  sweepStaleLoadEvalProfiles({ ...opts, tempDir });
  mkdirSync(tempDir, { recursive: true });
  return mkdtempSync(join(tempDir, `${LOAD_EVAL_PREFIX}${pid}_`));
}

export function buildLoadEvalChromeArgs(profileDir: string): string[] {
  return [
    "--headless",
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-gpu",
    "--ignore-gpu-blocklist",
    ...CHROME_HYGIENE_ARGV,
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ];
}
