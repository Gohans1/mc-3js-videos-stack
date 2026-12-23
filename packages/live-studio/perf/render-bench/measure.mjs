import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const JOB = join(dirname(fileURLToPath(import.meta.url)), "job.py");

export const benchEnv = (base, { lockPath, tmp, cache, chrome, swiftshader = false }) => {
  if (!lockPath) throw new Error("benchEnv needs the lock path: a moved temp folder would move the default lock");
  const env = { ...base };
  for (const key of ["LIVE_NO_GPU_LOCK", "LIVE_CHROME_SWIFTSHADER", "CLAUDE_CODE_SESSION_ID", "LIVE_PROJECT"])
    delete env[key];
  if (swiftshader) env.LIVE_CHROME_SWIFTSHADER = "1";
  return {
    ...env,
    LIVE_GPU_LOCK: lockPath,
    LIVE_CHROME_CACHE_DIR: cache,
    LIVE_RENDER_OUTLIVE: "1",
    CHROME: chrome,
    TMP: tmp,
    TEMP: tmp,
  };
};

export const accountRun = ({ startMs, endMs, fileMs, tickets, holds }) => {
  const doneMs = fileMs ?? endMs;
  let waitMs = 0,
    waitBeforeDone = 0,
    heldMs = 0,
    freeFrom = startMs;
  const waited = (from, to) => {
    waitMs += Math.max(0, to - from);
    waitBeforeDone += Math.max(0, Math.min(to, doneMs) - from);
  };
  const asked = new Set();
  for (const hold of holds.toSorted((x, y) => x.startedAt - y.startedAt)) {
    const ticket = tickets.find((t) => t.pid === hold.pid && !asked.has(t) && t.askedAt <= hold.startedAt);
    if (ticket) asked.add(ticket);
    const askedAt = hold.askedAt ?? ticket?.askedAt ?? hold.startedAt;
    waited(Math.max(askedAt, freeFrom), hold.startedAt);
    heldMs += hold.goneAt - hold.startedAt;
    freeFrom = hold.goneAt;
  }
  const lastAsk = tickets.findLast((t) => !asked.has(t) && !holds.some((h) => h.pid === t.pid));
  if (lastAsk) waited(Math.max(lastAsk.askedAt, freeFrom), endMs);
  const wallMs = doneMs - startMs;
  return { wallMs, waitMs, heldMs, ownMs: wallMs - waitBeforeDone };
};

export const measure = ({ env, signal, ...job }) =>
  new Promise((resolve, reject) => {
    const { argv, out } = job;
    const spec = `${out}.spec.json`;
    writeFileSync(spec, JSON.stringify({ ...job, ownerPid: process.pid }));
    rmSync(out, { force: true });
    const child = spawn("python", [JOB, spec], { env, stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
    signal?.addEventListener("abort", () => child.kill());
    child.once("error", reject);
    child.once("close", (code) => {
      try {
        resolve(JSON.parse(readFileSync(out, "utf8")));
      } catch {
        reject(new Error(`the measuring wrapper ended with ${code} and no result: ${argv.join(" ")}`));
      }
    });
  });
