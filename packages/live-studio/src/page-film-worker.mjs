import { spawn } from "node:child_process";

import { attachChildToKillOnExit, killProcessTree } from "./kill-process.mjs";

const MAX_RSS = 512 * 1024 * 1024;
const DEFAULT_BUILD_TIMEOUT_MS = 120_000;

export const createFilmWorker = (
  cli,
  { timeoutMs = DEFAULT_BUILD_TIMEOUT_MS, spawnFn = spawn } = {},
) => {
  let current = null,
    closed = false;
  const stop = () => {
    const worker = current;
    current = null;
    if (worker) {
      if (worker.timer) {
        clearTimeout(worker.timer);
        worker.timer = null;
      }
      const pid = worker.proc.pid;
      if (pid) {
        killProcessTree(pid, () => {
          try {
            worker.proc.kill();
          } catch {}
        });
      } else {
        try {
          worker.proc.kill();
        } catch {}
      }
    }
    return worker?.exited;
  };
  const start = () => {
    if (closed || current) return current;
    const proc = spawnFn(process.execPath, [cli, "--serve"], {
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      windowsHide: true,
    });
    if (proc.pid) attachChildToKillOnExit(proc.pid);
    const worker = { proc, pending: null, timer: null };
    const settlePending = (message) => {
      if (worker.timer) {
        clearTimeout(worker.timer);
        worker.timer = null;
      }
      const reply = worker.pending;
      worker.pending = null;
      reply?.(message);
    };
    const lost = () => {
      if (current === worker) current = null;
      settlePending({ needsFullBuild: true });
    };
    worker.exited = new Promise((resolveExit) => {
      proc.once("exit", () => {
        resolveExit();
        lost();
      });
      proc.once("error", () => {
        resolveExit();
        lost();
      });
    });
    proc.on("message", (message) => {
      if (message?.rss > MAX_RSS) stop();
      settlePending(message);
    });
    current = worker;
    return worker;
  };
  const build = (config) =>
    new Promise((done) => {
      const worker = start();
      if (!worker) {
        done({ cancelled: true });
        return;
      }
      if (!worker.proc.connected) {
        void stop();
        done({ needsFullBuild: true });
        return;
      }
      worker.pending = (message) => {
        done(message);
      };
      if (timeoutMs > 0) {
        worker.timer = setTimeout(() => {
          worker.timer = null;
          const reply = worker.pending;
          worker.pending = null;
          void stop();
          reply?.({ needsFullBuild: true, timedOut: true });
        }, timeoutMs);
        worker.timer.unref?.();
      }
      try {
        worker.proc.send({ config });
      } catch {
        if (worker.timer) {
          clearTimeout(worker.timer);
          worker.timer = null;
        }
        worker.pending = null;
        void stop();
        done({ needsFullBuild: true });
      }
    });
  const restart = async () => {
    if (!current) return;
    await stop();
    start();
  };
  const close = () => {
    closed = true;
    return stop();
  };
  return { start, build, restart, close };
};
