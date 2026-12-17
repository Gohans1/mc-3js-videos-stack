import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  createWebViewProfile,
  getPendingProfileRemovals,
  isPidAlive,
  removeProfileDir,
  sweepStaleWebViewProfiles,
} from "../webview-profile.ts";

const sandboxes: string[] = [];

function makeSandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), "wv-prof-test-"));
  sandboxes.push(dir);
  return dir;
}

afterEach(() => {
  while (sandboxes.length > 0) {
    const dir = sandboxes.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("webview-profile", () => {
  test("isPidAlive identifies current live process, invalid PIDs, and exited child PID", () => {
    expect(isPidAlive(process.pid)).toBe(true);
    expect(isPidAlive(0)).toBe(false);
    expect(isPidAlive(-42)).toBe(false);
    expect(isPidAlive(1.5)).toBe(false);

    const exited = spawnSync(process.execPath, ["--version"], { encoding: "utf8" });
    expect(exited.status).toBe(0);
    expect(typeof exited.pid).toBe("number");
    expect(isPidAlive(exited.pid!)).toBe(false);
  });

  test("sweepStaleWebViewProfiles removes dead-PID and stale legacy dirs while preserving live-PID and fresh legacy dirs", () => {
    const root = makeSandbox();
    const nowMs = 2_000_000_000;
    const fifteenMinMs = 15 * 60 * 1000;

    const deadDir = join(root, "wv-test-90001-dead");
    const liveDir = join(root, "wv-test-90002-live");
    const freshLegacyDir = join(root, "wv-test-legacyfresh");
    const staleLegacyDir = join(root, "wv-test-legacystale");
    const otherPrefixDir = join(root, "other-90001-keep");
    const matchingFile = join(root, "wv-test-90001-file");

    for (const d of [deadDir, liveDir, freshLegacyDir, staleLegacyDir, otherPrefixDir]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "lock"), "1");
    }
    writeFileSync(matchingFile, "keep");

    const freshDate = new Date(nowMs - 5 * 60 * 1000);
    utimesSync(freshLegacyDir, freshDate, freshDate);
    const staleDate = new Date(nowMs - fifteenMinMs - 60_000);
    utimesSync(staleLegacyDir, staleDate, staleDate);

    const removed = sweepStaleWebViewProfiles("wv-test", {
      tempDir: root,
      isAlive: (pid) => pid === 90002,
      now: () => nowMs,
    });

    expect(removed).toBe(2);
    expect(existsSync(deadDir)).toBe(false);
    expect(existsSync(staleLegacyDir)).toBe(false);
    expect(existsSync(liveDir)).toBe(true);
    expect(existsSync(freshLegacyDir)).toBe(true);
    expect(existsSync(otherPrefixDir)).toBe(true);
    expect(existsSync(matchingFile)).toBe(true);
  });

  test("createWebViewProfile normalizes prefix, encodes PID, sweeps dead dirs, and reuses per-process dir until removed", () => {
    const root = makeSandbox();
    const deadDir = join(root, "reuse-prof-70001-old");
    const liveDir = join(root, "reuse-prof-70002-live");
    mkdirSync(deadDir, { recursive: true });
    mkdirSync(liveDir, { recursive: true });

    const first = createWebViewProfile("reuse-prof", {
      tempDir: root,
      pid: 70002,
      isAlive: (pid) => pid === 70002,
    });
    expect(basename(first).startsWith("reuse-prof-70002-")).toBe(true);
    expect(existsSync(first)).toBe(true);
    expect(existsSync(deadDir)).toBe(false);
    expect(existsSync(liveDir)).toBe(true);

    const second = createWebViewProfile("reuse-prof-", {
      tempDir: root,
      pid: 70002,
      isAlive: (pid) => pid === 70002,
    });
    expect(second).toBe(first);

    expect(removeProfileDir(first)).toBe(true);
    expect(existsSync(first)).toBe(false);

    const third = createWebViewProfile("reuse-prof-", {
      tempDir: root,
      pid: 70002,
      isAlive: (pid) => pid === 70002,
    });
    expect(third).not.toBe(first);
    expect(existsSync(third)).toBe(true);
  });

  test("removeProfileDir uses ~1.7s transient backoff by default and supports fast bounded options", async () => {
    const root = makeSandbox();
    const unlocked = join(root, "unlocked");
    mkdirSync(unlocked, { recursive: true });
    const fastSleeps: number[] = [];
    expect(removeProfileDir(unlocked, (ms) => fastSleeps.push(ms))).toBe(true);
    expect(existsSync(unlocked)).toBe(false);
    expect(fastSleeps).toEqual([]);

    const sleeps: number[] = [];
    const lockedByError = join(root, "ebusy-sim");
    mkdirSync(lockedByError, { recursive: true });
    const ok = removeProfileDir(
      lockedByError,
      (ms) => sleeps.push(ms),
      () => {
        const err = new Error("EBUSY") as Error & { code: string };
        err.code = "EBUSY";
        throw err;
      },
    );
    expect(ok).toBe(false);
    expect(sleeps).toEqual([80, 120, 160, 200, 240, 240, 240, 240, 240]);
    expect(getPendingProfileRemovals()).toContain(lockedByError);
    expect(removeProfileDir(lockedByError)).toBe(true);
    expect(getPendingProfileRemovals()).not.toContain(lockedByError);

    const realLocked = join(root, "real-locked");
    mkdirSync(realLocked, { recursive: true });
    const holder = Bun.spawn([process.execPath, "-e", 'console.log("ready"); setInterval(() => {}, 1000);'], {
      cwd: realLocked,
      stdout: "pipe",
      stderr: "ignore",
    });
    try {
      const reader = holder.stdout.getReader();
      await reader.read();
      reader.releaseLock();
      const startedAt = performance.now();
      const removed = removeProfileDir(realLocked, { maxAttempts: 3, retryDelayMs: 40 });
      const elapsedMs = performance.now() - startedAt;
      expect(elapsedMs).toBeLessThan(800);
      if (process.platform === "win32") {
        expect(removed).toBe(false);
        expect(existsSync(realLocked)).toBe(true);
        expect(getPendingProfileRemovals()).toContain(realLocked);
      }
    } finally {
      holder.kill();
      await holder.exited;
      removeProfileDir(realLocked);
    }
  });
});
