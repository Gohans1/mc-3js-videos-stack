import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isPidAlive } from "../src/gpu-lock.mjs";

const STUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const RENDER_CLI = join(STUDIO_DIR, "render.mjs");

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

test("a render that queued says which film files changed after its code was built", { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-queued-code-"));
  const lockPath = join(dir, "gpu.lock");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  cpSync(join(STUDIO_DIR, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(resolve(STUDIO_DIR, "../film-stage"), join(dir, "node_modules/film-stage"), "junction");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: process.execPath } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, film: "holder", what: "final", startedAt: Date.now(), token: "held" }));

  const render = spawn("bun", [RENDER_CLI, "stills", "--at", "1"], { cwd: dir, env: { ...process.env, LIVE_GPU_LOCK: lockPath } });
  t.after(() => render.kill("SIGKILL"));
  let output = "";
  for (const stream of [render.stdout, render.stderr]) stream.on("data", (chunk) => (output += chunk));
  const ended = new Promise((done) => render.on("close", done));
  const queued = () => existsSync(`${lockPath}.queue`) && readdirSync(`${lockPath}.queue`).length > 0;
  while (!queued() && render.exitCode === null) await new Promise((done) => setTimeout(done, 200));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 6 }));
  await new Promise((done) => setTimeout(done, 2500));
  unlinkSync(lockPath);
  await ended;

  assert.match(output, /drawing the code as of \d\d:\d\d/);
  assert.match(output, /changed since[^\n]*src\/edit\.json/);
});
