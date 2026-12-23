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
  const askedBefore = (hold) =>
    hold.askedAt ?? tickets.find((t) => t.pid === hold.pid && t.askedAt <= hold.startedAt)?.askedAt ?? hold.startedAt;
  return {
    wallMs: (fileMs ?? endMs) - startMs,
    waitMs: holds.reduce((sum, hold) => sum + Math.max(0, hold.startedAt - askedBefore(hold)), 0),
    heldMs: holds.reduce((sum, hold) => sum + hold.goneAt - hold.startedAt, 0),
  };
};

export const measure = ({ env, ...job }) =>
  new Promise((resolve, reject) => {
    const { argv, out } = job;
    const spec = `${out}.spec.json`;
    writeFileSync(spec, JSON.stringify({ ...job, ownerPid: process.pid }));
    rmSync(out, { force: true });
    const child = spawn("python", [JOB, spec], { env, stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
    child.once("error", reject);
    child.once("close", (code) => {
      try {
        resolve(JSON.parse(readFileSync(out, "utf8")));
      } catch {
        reject(new Error(`the measuring wrapper ended with ${code} and no result: ${argv.join(" ")}`));
      }
    });
  });
