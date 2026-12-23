import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const STUDIO = join(dirname(fileURLToPath(import.meta.url)), "..");

const failingPoster = (t, args, old, before = () => {}, env = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "render-poster-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(
    resolve(STUDIO, "../film-stage"),
    join(dir, "node_modules/film-stage"),
    process.platform === "win32" ? "junction" : "dir",
  );
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: process.execPath } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  mkdirSync(join(dir, "renders"));
  for (const name of old) writeFileSync(join(dir, "renders", name), `old ${name}`);
  before(dir);

  const run = spawnSync(
    "bun",
    [join(STUDIO, "render.mjs"), "poster", "--at", "1", "--retries", "0", ...args],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock"), ...env },
    },
  );

  assert.equal(run.status, 1, run.stdout + run.stderr);
  return {
    said: run.stderr,
    printed: run.stdout,
    left: (name) => existsSync(join(dir, "renders", name)),
    kept: (name) => readFileSync(join(dir, "renders/.prev", name), "utf8"),
  };
};

test("a poster render that fails leaves no old poster under the name it was asked for", (t) => {
  const renders = failingPoster(t, [], ["poster_1s.png", "poster_3s.png"]);

  assert.equal(renders.left("poster_1s.png"), false);
  assert.equal(renders.kept("poster_1s.png"), "old poster_1s.png");
  assert.equal(renders.left("poster_3s.png"), true);
});

test("a failed poster --out moves the file it was to write and no other", (t) => {
  const renders = failingPoster(t, ["--out", "renders/thumb.png"], ["thumb.png", "poster_1s.png"]);

  assert.equal(renders.left("thumb.png"), false);
  assert.equal(renders.kept("thumb.png"), "old thumb.png");
  assert.equal(renders.left("poster_1s.png"), true);
});

test("a failed poster --out leaves a file another run wrote since this one started", (t) => {
  const soon = new Date(Date.now() + 60_000);
  const renders = failingPoster(t, ["--out", "renders/thumb.png"], ["thumb.png"], (dir) =>
    utimesSync(join(dir, "renders/thumb.png"), soon, soon),
  );

  assert.equal(renders.left("thumb.png"), true);
});

test("a run that gave up waiting for the GPU ends with its wait on the time line", { timeout: 60_000 }, (t) => {
  const holder = { pid: process.pid, film: "zz-holder", what: "clip", token: "t" };
  const { said, printed } = failingPoster(
    t,
    [],
    [],
    (dir) => writeFileSync(join(dir, "gpu.lock"), JSON.stringify({ ...holder, heartbeatAt: Date.now() })),
    { LIVE_GPU_LOCK_TIMEOUT_MS: "3000" },
  );

  assert.match(said, new RegExp(`timed out waiting for GPU render lock after 3s .*held by pid ${process.pid} film zz-holder`));
  assert.match(printed, /^time: queued \d+s; work: build /m);
});
