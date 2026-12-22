import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isPidAlive } from "../src/gpu-lock.mjs";

const RENDER_CLI = join(dirname(fileURLToPath(import.meta.url)), "../render.mjs");

test("render status lists whose turn is whose, and cancel only ends this session's render", { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-queue-"));
  const lockPath = join(dir, "gpu.lock");
  const sleepers = [];
  t.after(() => {
    for (const sleeper of sleepers) sleeper.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  mkdirSync(join(dir, "src"));
  mkdirSync(`${lockPath}.queue`);
  writeFileSync(join(dir, "package.json"), "{}");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  const fakeRender = join(dir, "render.mjs");
  writeFileSync(fakeRender, "await new Promise((done) => setTimeout(done, 90_000));\n");
  const start = (session) => {
    const sleeper = spawn("bun", [fakeRender], { stdio: "ignore" });
    sleepers.push(sleeper);
    return { pid: sleeper.pid, film: `film-${session}`, what: "stills", startedAt: Date.now() - 120_000, session, token: session };
  };
  const theirs = start("theirs");
  const mine = start("mine");
  writeFileSync(lockPath, JSON.stringify(theirs));
  writeFileSync(join(`${lockPath}.queue`, `0000000000000001-000001-${mine.pid}-mine.ticket`), JSON.stringify(mine));

  const render = (...args) =>
    spawnSync("bun", [RENDER_CLI, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_GPU_LOCK: lockPath, CLAUDE_CODE_SESSION_ID: "mine" },
    });

  const status = render("status").stdout;
  assert.match(status, new RegExp(`held by pid ${theirs.pid} .*another session`));
  assert.match(status, new RegExp(`1\\. pid ${mine.pid} .*yours`));
  assert.match(status, new RegExp(`next: bun run render cancel ${mine.pid}`));

  const refused = render("cancel", String(theirs.pid));
  assert.equal(refused.status, 2, refused.stderr);
  assert.ok(isPidAlive(theirs.pid), "another session's render was stopped");

  const cancelled = render("cancel", String(mine.pid));
  assert.equal(cancelled.status, 0, cancelled.stderr);
  assert.ok(!isPidAlive(mine.pid), "my render is still alive");
  assert.doesNotMatch(render("status").stdout, new RegExp(`pid ${mine.pid}`));
});
