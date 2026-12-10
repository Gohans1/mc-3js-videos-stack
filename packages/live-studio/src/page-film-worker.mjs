import { spawn } from "node:child_process";

const MAX_RSS = 512 * 1024 * 1024;

export const createFilmWorker = (cli) => {
  let current = null,
    closed = false;
  const stop = () => {
    const worker = current;
    current = null;
    try {
      worker?.proc.kill();
    } catch {}
    return worker?.exited;
  };
  const start = () => {
    if (closed || current) return current;
    const proc = spawn(process.execPath, [cli, "--serve"], {
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      windowsHide: true,
    });
    const worker = { proc, pending: null };
    const lost = () => {
      if (current === worker) current = null;
      worker.pending?.({ needsFullBuild: true });
    };
    worker.exited = new Promise((resolveExit) => {
      proc.once("exit", () => {
        resolveExit();
        lost();
      });
    });
    proc.once("error", lost);
    proc.on("message", (message) => {
      const reply = worker.pending;
      worker.pending = null;
      if (message.rss > MAX_RSS) stop();
      reply?.(message);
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
      worker.pending = (message) => {
        worker.pending = null;
        done(message);
      };
      worker.proc.send({ config });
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
