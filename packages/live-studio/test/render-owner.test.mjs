import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isPidAlive } from "../src/gpu-lock.mjs";

const STUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const gitBash = process.platform === "win32" && Boolean(process.env.MSYSTEM);

const until = async (check, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = check();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 200));
  }
  return null;
};

test("a queued render whose shell was killed leaves the queue", { skip: !gitBash, timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-owner-"));
  const lockPath = join(dir, "gpu.lock");
  const queueDir = `${lockPath}.queue`;
  let renderPid = 0;
  t.after(() => {
    if (renderPid && isPidAlive(renderPid)) spawnSync("taskkill", ["/PID", String(renderPid), "/T", "/F"]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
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
    { env: { ...process.env, LIVE_GPU_LOCK: lockPath }, stdio: "ignore" },
  );
  const tickets = () => (existsSync(queueDir) ? readdirSync(queueDir).filter((name) => name.endsWith(".ticket")) : []);
  const ticket = await until(() => tickets()[0], 60_000);
  assert.ok(ticket, "the render never queued");
  renderPid = JSON.parse(readFileSync(join(queueDir, ticket), "utf8")).pid;
  await new Promise((done) => setTimeout(done, 5000));
  assert.ok(isPidAlive(renderPid), "a render whose shell lives keeps waiting");

  spawnSync("taskkill", ["/PID", String(shell.pid), "/T", "/F"]);

  assert.ok(await until(() => !isPidAlive(renderPid), 20_000), "the orphaned render is still waiting");
  assert.deepEqual(tickets(), []);
});
