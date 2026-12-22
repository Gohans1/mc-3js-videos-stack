import { expect, jest, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { watchOwner } from "../src/owner-watch.mjs";

const STUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const gitBash = process.platform === "win32" && Boolean(process.env.MSYSTEM);

test.skipIf(!gitBash)(
  "a render whose shell lives is left alone",
  async () => {
    jest.useFakeTimers();
    try {
      let stops = 0;
      await watchOwner(() => stops++);
      jest.advanceTimersByTime(60_000);
      expect(stops).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  },
  120_000,
);

test.skipIf(!gitBash)(
  "a queued render whose shell was killed leaves the queue",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "render-owner-"));
    const lockPath = join(dir, "gpu.lock");
    try {
      cpSync(join(STUDIO_DIR, "demo/src"), join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "node_modules"), { recursive: true });
      symlinkSync(resolve(STUDIO_DIR, "../film-stage"), join(dir, "node_modules/film-stage"), "junction");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: process.execPath } }));
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, film: "holder", what: "final", startedAt: Date.now(), token: "held" }));

      const posix = (path) => path.replaceAll("\\", "/");
      const shell = spawn(
        "bash",
        ["-c", `cd '${posix(dir)}' && timeout 100 bun '${posix(join(STUDIO_DIR, "render.mjs"))}' stills --at 1; true`],
        { env: { ...process.env, LIVE_GPU_LOCK: lockPath } },
      );
      let output = "";
      const everyHolderGone = new Promise((done) => shell.on("close", done));
      const queued = new Promise((done) => {
        for (const stream of [shell.stdout, shell.stderr])
          stream.on("data", (chunk) => {
            output += chunk;
            if (output.includes("waiting for GPU render lock")) done();
          });
      });
      await Promise.race([queued, everyHolderGone]);
      expect(output).toContain("waiting for GPU render lock");

      spawnSync("taskkill", ["/PID", String(shell.pid), "/T", "/F"]);
      await everyHolderGone;

      expect(output).toContain("the command that started this render is gone");
      expect(readdirSync(`${lockPath}.queue`)).toEqual([]);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {}
    }
  },
  180_000,
);
