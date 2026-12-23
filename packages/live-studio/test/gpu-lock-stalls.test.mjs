import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";

const LOCK_URL = pathToFileURL(join(import.meta.dirname, "../src/gpu-lock.mjs")).href;
const windowsOnly = { skip: process.platform !== "win32", timeout: 30_000 };
const FROZEN = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);";
const suspendThisWaiter = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);

const tempLock = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-stalls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const lockPath = join(dir, "gpu.lock");
  mkdirSync(`${lockPath}.queue`);
  return { dir, lockPath };
};

const startProcess = async (t, body) => {
  const child = spawn(process.execPath, ["-e", `console.log("ready");\n${body}`], {
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  t.after(() => child.kill());
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const said = (text) =>
    new Promise((resolve) => {
      const check = () => {
        if (!output.includes(text)) return;
        child.stdout.off("data", check);
        resolve();
      };
      child.stdout.on("data", check);
      check();
    });
  await said("ready");
  return Object.assign(child, { said });
};

const fileOlderCodeTicket = (lockPath, pid, { place = 1, startedAt = Date.now() } = {}) => {
  const path = join(`${lockPath}.queue`, `${String(place).padStart(16, "0")}-000001-${pid}-t.ticket`);
  writeFileSync(path, JSON.stringify({ pid, film: "other", what: "stills", startedAt, token: "t" }));
  return path;
};

const ask = (lockPath, options) =>
  acquireGpuRenderLock({
    lockPath,
    film: "mine",
    what: "stills",
    pollMs: 20,
    timeoutMs: 8000,
    handleSignals: false,
    log: () => {},
    ...options,
  });

test("a frozen first ticket is passed over, a living one behind it keeps its turn", windowsOnly, async (t) => {
  const { lockPath } = tempLock(t);
  const frozen = await startProcess(t, FROZEN);
  const slow = await startProcess(
    t,
    "setInterval(() => { const end = performance.now() + 5; while (performance.now() < end); }, 100);",
  );
  const frozenTicket = fileOlderCodeTicket(lockPath, frozen.pid, { place: 1 });
  const slowTicket = fileOlderCodeTicket(lockPath, slow.pid, { place: 2 });
  const lines = [];

  await assert.rejects(
    ask(lockPath, { frozenMs: 1000, timeoutMs: 6000, log: (line) => lines.push(line) }),
    /timed out waiting for GPU render lock/,
  );

  assert.equal(existsSync(frozenTicket), false);
  assert.equal(existsSync(slowTicket), true);
  assert.equal(existsSync(lockPath), false);
  assert.match(lines.join("\n"), new RegExp(`pid ${frozen.pid} .*has not run`));
});

test("a render waiting for GPU memory keeps its turn", windowsOnly, async (t) => {
  const { lockPath } = tempLock(t);
  const waiter = await startProcess(
    t,
    `const { acquireGpuRenderLock } = await import(${JSON.stringify(LOCK_URL)});
     await acquireGpuRenderLock({ lockPath: ${JSON.stringify(lockPath)}, minFreeVramMb: 4096,
       getFreeVramMb: async () => 1, timeoutMs: 30_000, log: console.log });`,
  );
  await waiter.said("waiting for GPU free VRAM");

  await assert.rejects(ask(lockPath, { frozenMs: 2000, timeoutMs: 8000 }), /timed out/);
  assert.equal(existsSync(lockPath), false);
});

test("a ticket whose pid now belongs to a newer program is dropped at once", windowsOnly, async (t) => {
  const { lockPath } = tempLock(t);
  const newcomer = await startProcess(t, "setInterval(() => {}, 100);");
  const dead = fileOlderCodeTicket(lockPath, newcomer.pid, { startedAt: Date.now() - 60_000 });

  const lock = await ask(lockPath, { timeoutMs: 6000 });

  assert.equal(existsSync(dead), false);
  lock.release();
});

test("a holder that started slowly is not mistaken for a reused pid", windowsOnly, async (t) => {
  const { lockPath } = tempLock(t);
  const holder = await startProcess(t, "setInterval(() => {}, 100);");
  const uptimeBasedStartAfterSlowBoot = Date.now() + 20_000;
  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: holder.pid,
      pidStartedAt: uptimeBasedStartAfterSlowBoot,
      film: "other",
      what: "clip",
      startedAt: Date.now(),
      heartbeatAt: Date.now(),
      token: "slow-start",
    }),
  );

  await assert.rejects(ask(lockPath, { timeoutMs: 4000 }), /held by pid/);
});

const afterSleepOrClockJump = () => Date.now() + 31 * 60_000;

test("a holder that still beats keeps the lock when its beat looks over the stale limit", { timeout: 15_000 }, async (t) => {
  const { lockPath } = tempLock(t);
  const holder = await ask(lockPath, { heartbeatMs: 50 });
  t.after(() => holder.release());

  await assert.rejects(
    ask(lockPath, { now: afterSleepOrClockJump, heartbeatMs: 400, timeoutMs: 5000 }),
    /timed out/,
  );
});

test("time a waiter did not run itself does not count as a holder's silence", { timeout: 15_000 }, async (t) => {
  const { lockPath } = tempLock(t);
  const other = await startProcess(t, "setInterval(() => {}, 100);");
  const holder = JSON.stringify({ pid: other.pid, heartbeatAt: Date.now() - 31 * 60_000, token: "asleep" });
  writeFileSync(lockPath, holder);

  await assert.rejects(
    ask(lockPath, { heartbeatMs: 500, timeoutMs: 1900, log: suspendThisWaiter }),
    /timed out/,
  );
  assert.equal(readFileSync(lockPath, "utf8"), holder);
});

test("time a waiter did not run itself does not count against a ticket ahead", { timeout: 15_000 }, async (t) => {
  const { lockPath } = tempLock(t);
  const other = await startProcess(t, "setInterval(() => {}, 100);");
  writeFileSync(lockPath, JSON.stringify({ pid: other.pid, heartbeatAt: Date.now(), token: "drawing" }));
  const ticket = fileOlderCodeTicket(lockPath, process.pid);
  const asleepToo = () => ({ startedMs: null, cycles: 0n });

  await assert.rejects(
    ask(lockPath, { getProcessUsage: asleepToo, frozenMs: 1000, timeoutMs: 1900, log: suspendThisWaiter }),
    /timed out/,
  );
  assert.equal(existsSync(ticket), true);
});

test("a holder whose lock another render took says so, once", async (t) => {
  const { lockPath } = tempLock(t);
  const lines = [];
  const lock = await ask(lockPath, { log: (line) => lines.push(line) });
  t.after(() => lock.release());
  writeFileSync(lockPath, JSON.stringify({ pid: 4242, film: "taker", token: "taken" }));

  lock.touch();
  lock.touch();

  assert.equal(lines.length, 1);
  assert.match(lines[0], /lock lost.*pid 4242 film taker/);
});

test("a holder whose lock file was removed says so", async (t) => {
  const { lockPath } = tempLock(t);
  const lines = [];
  const lock = await ask(lockPath, { log: (line) => lines.push(line) });
  t.after(() => lock.release());
  unlinkSync(lockPath);

  lock.touch();

  assert.match(lines.join("\n"), /lock lost.*removed/);
});

test("a ticket filed after the clock was set back is not taken for a reused pid", windowsOnly, async (t) => {
  const { lockPath } = tempLock(t);
  const holder = await ask(lockPath);
  t.after(() => holder.release());
  const waiter = await startProcess(
    t,
    `const { acquireGpuRenderLock } = await import(${JSON.stringify(LOCK_URL)});
     await acquireGpuRenderLock({ lockPath: ${JSON.stringify(lockPath)}, now: () => Date.now() - 60_000,
       pollMs: 30_000, timeoutMs: 60_000, log: console.log });`,
  );
  await waiter.said("waiting for GPU render lock");
  const [ticket] = readdirSync(`${lockPath}.queue`);

  await assert.rejects(ask(lockPath, { timeoutMs: 500 }), /timed out/);

  assert.equal(existsSync(join(`${lockPath}.queue`, ticket)), true);
});

test("two renders that pass the same frozen ticket never hold the GPU together", windowsOnly, async (t) => {
  const { dir, lockPath } = tempLock(t);
  const frozen = await startProcess(t, FROZEN);
  const ROUNDS = 12;
  const inside = join(dir, "inside");
  const racer = `
    const { acquireGpuRenderLock } = await import(${JSON.stringify(LOCK_URL)});
    const { writeFileSync, rmSync } = await import("node:fs");
    let together = 0;
    for (let i = 0; i < ${ROUNDS}; i++) {
      const lock = await acquireGpuRenderLock({ lockPath: ${JSON.stringify(lockPath)},
        pollMs: 5, frozenMs: 100, timeoutMs: 20_000, log: () => {} });
      try { writeFileSync(${JSON.stringify(inside)}, "", { flag: "wx" }); } catch { together++; }
      await Bun.sleep(20);
      rmSync(${JSON.stringify(inside)}, { force: true });
      lock.release();
    }
    console.log("together " + together);
  `;
  const ticket = fileOlderCodeTicket(lockPath, frozen.pid);
  let passed = 0;
  const refile = watch(`${lockPath}.queue`, () => {
    if (existsSync(ticket)) return;
    passed++;
    fileOlderCodeTicket(lockPath, frozen.pid);
  });
  t.after(() => refile.close());

  const results = await Promise.all(
    [0, 1].map(async () => {
      const child = Bun.spawn([process.execPath, "-e", racer], { stdout: "pipe", stderr: "inherit" });
      t.after(() => child.kill());
      return (await new Response(child.stdout).text()).trim();
    }),
  );

  assert.deepEqual(results, ["together 0", "together 0"]);
  assert.ok(passed >= ROUNDS, `the frozen ticket was passed ${passed} times`);
});

test("a helper that never ends neither holds up its caller nor keeps it from exiting", { timeout: 90_000 }, async (t) => {
  const { dir } = tempLock(t);
  const script = join(dir, "caller.mjs");
  writeFileSync(
    script,
    `import { ChildProcess } from "node:child_process";
     import { runHelper } from ${JSON.stringify(LOCK_URL)};
     ChildProcess.prototype.kill = () => true;
     process.on("exit", () => console.log(Math.round(performance.now() - asked)));
     const asked = performance.now();
     console.log(await runHelper(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], 300));`,
  );
  const caller = Bun.spawn([process.execPath, script], { stdout: "pipe", stderr: "inherit" });
  t.after(() => caller.kill());

  const [output] = await Promise.all([new Response(caller.stdout).text(), caller.exited]);

  const [answer, exitedAfterMs] = output.trim().split(/\s+/);
  assert.equal(answer, "null");
  assert.ok(Number(exitedAfterMs) < 25_000, `the caller exited ${exitedAfterMs} ms after asking`);
});
