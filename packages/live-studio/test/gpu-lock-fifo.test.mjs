import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { acquireGpuRenderLock, queryFreeVramMb } from "../src/gpu-lock.mjs";
import { isTransientGpuError, runWithGpuRetries } from "../src/render-retry.mjs";

const STUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const RENDER_CLI = join(STUDIO_DIR, "render.mjs");

const runCli = (script, dir, args) =>
  spawnSync("bun", [script, ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock") },
  });

test("acquireGpuRenderLock never steals a live PID lock older than 30 minutes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-live-old-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");
  const twoHoursAgo = Date.now() - 2 * 60 * 60_000;
  writeFileSync(
    lockPath,
    JSON.stringify({ pid: 424242, film: "long-final", what: "final", startedAt: twoHoursAgo, token: "live-old" }),
  );

  await assert.rejects(
    () =>
      acquireGpuRenderLock({
        lockPath,
        film: "challenger",
        what: "stills",
        pollMs: 10,
        timeoutMs: 60,
        staleMs: 10,
        isAlive: (pid) => pid === 424242 || pid === process.pid,
      }),
    /timed out waiting for GPU render lock.*held by pid 424242 film long-final/,
  );

  const current = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(current.token, "live-old");
  assert.equal(current.pid, 424242);
});

test(
  "looking up the holder's start time does not block the waiter, and a reused PID is still reclaimed",
  { skip: process.platform !== "win32" },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "gpu-lock-probe-"));
    const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    t.after(() => {
      other.kill();
      rmSync(dir, { recursive: true, force: true });
    });
    const lockPath = join(dir, "gpu.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: other.pid, pidStartedAt: 1, film: "reused", what: "clip", token: "probe-old" }),
    );

    const pending = acquireGpuRenderLock({
      lockPath,
      film: "next",
      what: "stills",
      pollMs: 20,
      timeoutMs: 15000,
      handleSignals: false,
      log: () => {},
    });
    assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).film, "reused");
    const lock = await pending;
    assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).film, "next");
    lock.release();
  },
);

test("acquireGpuRenderLock enforces strict FIFO order across 3 concurrent waiters and evicts dead waiter tickets", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-fifo-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");
  const queueDir = `${lockPath}.queue`;
  mkdirSync(queueDir, { recursive: true });

  const holder = await acquireGpuRenderLock({ lockPath, film: "holder", what: "clip" });

  writeFileSync(
    join(queueDir, "0000000000000001-000001-999999998-dead.ticket"),
    JSON.stringify({ pid: 999999998, film: "dead-waiter", what: "stills", startedAt: 1, token: "dead" }),
  );

  const acquiredOrder = [];
  const baseTime = 1_700_000_000_000;
  const startWaiter = (film, offsetMs) =>
    acquireGpuRenderLock({
      lockPath,
      film,
      what: "stills",
      pollMs: 5,
      timeoutMs: 3000,
      isAlive: (pid) => pid === process.pid,
      now: () => baseTime + offsetMs,
      log: () => {},
    }).then(async (handle) => {
      acquiredOrder.push(film);
      await new Promise((resolve) => queueMicrotask(resolve));
      handle.release();
    });

  const w1 = startWaiter("waiter-1", 10);
  const w2 = startWaiter("waiter-2", 20);
  const w3 = startWaiter("waiter-3", 30);

  await new Promise((resolve) => queueMicrotask(resolve));
  assert.deepEqual(acquiredOrder, []);
  assert.equal(existsSync(join(queueDir, "0000000000000001-000001-999999998-dead.ticket")), false);

  holder.release();
  await Promise.all([w1, w2, w3]);
  assert.deepEqual(acquiredOrder, ["waiter-1", "waiter-2", "waiter-3"]);
  assert.equal(existsSync(lockPath), false);
});

test("acquireGpuRenderLock supports optional minFreeVramMb via DI hook and no-ops when unavailable", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-vram-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");

  let checks = 0;
  const logs = [];
  const handle = await acquireGpuRenderLock({
    lockPath,
    film: "vram-wait",
    what: "final",
    pollMs: 10,
    timeoutMs: 1000,
    minFreeVramMb: 2048,
    getFreeVramMb: async () => {
      checks++;
      return checks < 3 ? 512 : 4096;
    },
    log: (msg) => logs.push(msg),
  });
  assert.ok(checks >= 3);
  assert.match(logs[0] ?? "", /waiting for GPU free VRAM \(512 MB free < 2048 MB required\)/);
  handle.release();

  const noopHandle = await acquireGpuRenderLock({
    lockPath,
    film: "vram-noop",
    what: "stills",
    minFreeVramMb: 2048,
    getFreeVramMb: () => null,
  });
  noopHandle.release();

  const probing = queryFreeVramMb();
  assert.equal(await Promise.race([probing, "still running"]), "still running");
  const probed = await probing;
  assert.ok(probed === null || Number.isFinite(probed));
});

test("runWithGpuRetries releases and re-acquires GPU lock on transient failures and stops on fatal errors", async () => {
  assert.equal(isTransientGpuError("ERROR CONTEXT_LOST: the GPU dropped this page's WebGL context"), true);
  assert.equal(isTransientGpuError("Chrome exited (code 1) before finishing"), true);
  assert.equal(isTransientGpuError("TypeError: undefined is not an object"), false);

  const events = [];
  let lockSeq = 0;
  let attemptIdx = 0;
  let settles = 0;
  const retried = await runWithGpuRetries({
    maxRetries: 2,
    retryDelayMs: 0,
    minFreeVramMb: 1000,
    getFreeVramMb: async () => (++settles < 3 ? 512 : 4096),
    acquireLock: async () => {
      const id = ++lockSeq;
      events.push(`acquire:${id}`);
      return {
        id,
        release() {
          events.push(`release:${id}`);
        },
      };
    },
    runAttempt: async (lock) => {
      attemptIdx++;
      events.push(`run:${attemptIdx}:lock${lock.id}`);
      if (attemptIdx === 1) return { transientError: "CONTEXT_LOST", fatal: false };
      return { transientError: null, fatal: false };
    },
    onRetry: ({ attempt, maxRetries, reason }) => {
      events.push(`retry:${attempt}/${maxRetries}:${reason}`);
    },
  });
  assert.equal(retried.retriesUsed, 1);
  assert.equal(settles, 3);
  assert.deepEqual(events, [
    "acquire:1",
    "run:1:lock1",
    "retry:1/2:CONTEXT_LOST",
    "acquire:2",
    "release:1",
    "run:2:lock2",
    "release:2",
  ]);

  let fatalRuns = 0;
  const fatalResult = await runWithGpuRetries({
    maxRetries: 3,
    retryDelayMs: 0,
    acquireLock: async () => ({ release() {} }),
    runAttempt: async () => {
      fatalRuns++;
      return { transientError: "CONTEXT_LOST", fatal: true };
    },
  });
  assert.equal(fatalRuns, 1);
  assert.equal(fatalResult.retriesUsed, 0);
});

test("a render that retries takes its turn before a job that asked after it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-retry-turn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { lockPath: join(dir, "gpu.lock"), pollMs: 5, handleSignals: false, getProcessStart: null, log() {} };
  const order = [];
  let later;
  await runWithGpuRetries({
    maxRetries: 1,
    retryDelayMs: 40,
    acquireLock: ({ queuedAt } = {}) => acquireGpuRenderLock({ ...options, queuedAt }),
    runAttempt: async (lock, retryIndex) => {
      order.push(`retrying job, attempt ${retryIndex + 1}`);
      if (retryIndex > 0) return { transientError: null };
      await new Promise((resolve) => setTimeout(resolve, 10));
      later = acquireGpuRenderLock(options).then((next) => {
        order.push("later job");
        next.release();
      });
      return { transientError: "CONTEXT_LOST" };
    },
  });
  await later;
  assert.deepEqual(order, ["retrying job, attempt 1", "retrying job, attempt 2", "later job"]);
});

test("render CLI validates --retries and retries once by default on Chrome exit", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-retries-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  cpSync(join(STUDIO_DIR, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(
    resolve(STUDIO_DIR, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { chrome: process.execPath } }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));

  const badRetry = runCli(RENDER_CLI, dir, ["stills", "--at", "1", "--retries", "-1"]);
  assert.equal(badRetry.status, 2);
  assert.match(badRetry.stderr, /--retries takes a whole number from 0 to 10/);

  const capRetry = runCli(RENDER_CLI, dir, ["captions", "--retries", "1"]);
  assert.equal(capRetry.status, 2);
  assert.match(capRetry.stderr, /--retries does nothing for render captions/);

  const defaultRetry = runCli(RENDER_CLI, dir, ["stills", "--at", "1"]);
  assert.equal(defaultRetry.status, 1, defaultRetry.stdout + defaultRetry.stderr);
  assert.match(defaultRetry.stdout, /retrying \(1\/1\)/);
  assert.match(defaultRetry.stderr, /ERROR Chrome exited.*after 1 retry/);

  const zeroRetry = runCli(RENDER_CLI, dir, ["stills", "--at", "1", "--retries", "0"]);
  assert.equal(zeroRetry.status, 1, zeroRetry.stdout + zeroRetry.stderr);
  assert.doesNotMatch(zeroRetry.stdout, /retrying/);
  assert.match(zeroRetry.stderr, /ERROR Chrome exited/);
});
