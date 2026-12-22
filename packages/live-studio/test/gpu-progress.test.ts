import { describe, expect, jest, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";
import { holdRenderCacheEntry, pruneRenderCache } from "../src/render-cache.mjs";
import { createCpuActivity, evaluateWatchdogTick } from "../src/render-health.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "gpu-progress-"));
const MIN = 60_000;

describe("a build a job still serves from", () => {
  const entry = (root: string, name: string, minutesAgo: number) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "page.js"), "1");
    const when = new Date(Date.now() - minutesAgo * MIN);
    utimesSync(dir, when, when);
    return dir;
  };

  test("survives any number of newer builds until its process is gone", () => {
    const root = temp();
    try {
      const held = entry(root, "queued-job", 60);
      holdRenderCacheEntry(held);
      const when = new Date(Date.now() - 60 * MIN);
      utimesSync(held, when, when);
      for (let i = 0; i < 5; i++) entry(root, `newer-${i}`, i);

      pruneRenderCache(root, { keep: 4, protect: ["newer-0"] });
      expect(existsSync(join(held, "page.js"))).toBe(true);

      pruneRenderCache(root, { keep: 3, protect: ["newer-0"], isAlive: () => false });
      expect(existsSync(held)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("keeps a live job's unrenamed build however old it is", () => {
    const root = temp();
    try {
      const tmp = entry(root, `.tmp-abc-${process.pid}`, 6 * 60);
      pruneRenderCache(root, {});
      expect(existsSync(tmp)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("watchdog: what counts as progress", () => {
  const start = 1_000_000;
  const tick = (
    atMin: number,
    { lineMin, outputMin, busyMin, stepMin = null }: Record<string, number | null>,
  ) =>
    evaluateWatchdogTick({
      nowMs: start + atMin * MIN,
      finalPopsPending: false,
      finalPopsDeadline: Infinity,
      finalPopsBudgetMs: 0,
      orderPending: false,
      orderDeadline: Infinity,
      lastAlive: start + lineMin! * MIN,
      quietSince: start,
      lastOutput: start + outputMin! * MIN,
      busyAt: busyMin === null ? null : start + busyMin! * MIN,
      stepMs: stepMin === null ? null : stepMin! * MIN,
    });

  test("log lines do not keep an idle parts lab that saves nothing", () => {
    expect(tick(12, { lineMin: 11.9, outputMin: 5, busyMin: 5 })).toBeNull();
    expect(tick(13.5, { lineMin: 13.4, outputMin: 5, busyMin: 5 })?.kind).toBe("idle");
  });

  test("a page that computes is never stopped for saving nothing", () => {
    expect(tick(45, { lineMin: 44, outputMin: 0, busyMin: 44.9 })).toBeNull();
  });

  test("a scene build past the quiet limit keeps the GPU, but not for ever", () => {
    expect(tick(10, { lineMin: 0.5, outputMin: 0, busyMin: 9.9 })).toBeNull();
    expect(tick(31, { lineMin: 0.5, outputMin: 0, busyMin: 30.9 })?.kind).toBe("stuck");
  });

  test("a stall that would only repeat is not retried, a short quiet one is", () => {
    expect(tick(31, { lineMin: 0.5, outputMin: 0, busyMin: 30.9 })).toMatchObject({ retry: false });
    expect(tick(13.5, { lineMin: 13.4, outputMin: 5, busyMin: 5 })).toMatchObject({ retry: false });
    expect(tick(5, { lineMin: 0.5, outputMin: 0.5, busyMin: 0.5 })).toMatchObject({ retry: true });
  });

  test("a page that says how long a step may take is not given 30 minutes to hang in it", () => {
    expect(tick(4, { lineMin: 0.5, outputMin: 0.5, busyMin: 3.9, stepMin: 4 })).toBeNull();
    expect(tick(5, { lineMin: 0.5, outputMin: 0.5, busyMin: 4.9, stepMin: 4 })).toMatchObject({
      kind: "stuck",
      retry: false,
    });
  });

  test("a silent idle page is stopped after 4 minutes, with or without a CPU reading", () => {
    expect(tick(5, { lineMin: 0.5, outputMin: 0.5, busyMin: 0.5 })?.kind).toBe("stuck");
    expect(tick(5, { lineMin: 0.5, outputMin: 0.5, busyMin: null })?.kind).toBe("stuck");
  });

  test("without a CPU reading a chatty page is left alone", () => {
    expect(tick(45, { lineMin: 44, outputMin: 0, busyMin: null })).toBeNull();
  });
});

describe("Chrome CPU activity", () => {
  test("moves only when Chrome used a real share of a core", () => {
    let cpu = 100;
    let at = 0;
    const busyAt = createCpuActivity({ read: () => cpu, now: () => at });
    at = 10_000;
    cpu += 200;
    expect(busyAt()).toBe(0);
    at = 20_000;
    cpu += 9_000;
    expect(busyAt()).toBe(20_000);
  });

  test("is unknown when the CPU time cannot be read", () => {
    expect(createCpuActivity({ read: () => null })()).toBeNull();
  });
});

describe("GPU lock while a job holds or waits for it", () => {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

  test("a holder that never calls touch still beats", async () => {
    const dir = temp();
    const lockPath = join(dir, "gpu.lock");
    jest.useFakeTimers();
    try {
      const holder = await acquireGpuRenderLock({ lockPath });
      const first = read(lockPath).heartbeatAt;
      jest.advanceTimersByTime(MIN);
      expect(read(lockPath).heartbeatAt).toBe(first + MIN);
      holder.release();
    } finally {
      jest.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a waiter learns how long it waited", async () => {
    const dir = temp();
    const lockPath = join(dir, "gpu.lock");
    let clock = Date.now();
    try {
      const holder = await acquireGpuRenderLock({ lockPath });
      const waiter = acquireGpuRenderLock({ lockPath, pollMs: 10, now: () => clock, log: () => {} });
      clock += 40 * MIN;
      holder.release();
      const got = await waiter;
      expect(got.waitedMs).toBe(40 * MIN);
      got.release();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a head job that cannot get its GPU memory leaves and lets the queue move", async () => {
    const dir = temp();
    const lockPath = join(dir, "gpu.lock");
    try {
      const blocked = acquireGpuRenderLock({
        lockPath,
        pollMs: 10,
        minFreeVramMb: 2000,
        getFreeVramMb: async () => 100,
        vramTimeoutMs: 80,
        log: () => {},
      });
      const next = acquireGpuRenderLock({ lockPath, pollMs: 10, log: () => {} });
      await expect(blocked).rejects.toThrow(/GPU free VRAM/);
      (await next).release();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
