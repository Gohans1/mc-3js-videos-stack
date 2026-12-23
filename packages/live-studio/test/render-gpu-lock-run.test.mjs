import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));

const tempFilm = (t, prefix, pkg) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/scene.ts"), "export const buildScene = () => () => {};\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "lock-film", "live-studio": pkg }));
  return dir;
};

test("a clip run that takes the lock deletes the chunk temp files of killed renders, never a living one's", (t) => {
  const dir = tempFilm(t, "dead-tmp-", { chrome: process.execPath });
  writeFileSync(
    join(dir, "src/scene.ts"),
    "export const DURATION = 10; export const SHOTS_OUT = [{ t: 0 }]; export function buildScene() { return () => {}; }\n",
  );
  writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
  const stream = (folder, pid) => {
    mkdirSync(join(dir, "renders", folder), { recursive: true });
    const file = join(dir, "renders", folder, `c01.mp4.${pid}.00000000-0000-4000-8000-000000000000.tmp`);
    writeFileSync(file, "half a chunk");
    return file;
  };
  const gone = spawnSync("bun", ["-e", ""]).pid;
  const killed = [stream("chunks", gone), stream("final_chunks", gone)];
  const living = stream("chunks", process.pid);

  const run = spawnSync("bun", [RENDER, "clip", "--retries", "0"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock") },
  });

  assert.match(run.stderr, /Chrome exited/, run.stdout + run.stderr);
  assert.deepEqual(killed.filter(existsSync), []);
  assert.equal(existsSync(living), true);
});

test("an --entry run waiting for the GPU is told how a page without pictures skips the queue", (t) => {
  const dir = tempFilm(t, "lab-wait-", { chrome: process.execPath });
  mkdirSync(join(dir, "lab"));
  writeFileSync(join(dir, "lab/probe.ts"), 'import { done } from "live-studio/lab";\nawait done();\n');
  const holder = { pid: process.pid, film: "zz-holder", what: "clip", token: "t", heartbeatAt: Date.now() };
  writeFileSync(join(dir, "gpu.lock"), JSON.stringify(holder));

  const run = spawnSync(
    "bun",
    [RENDER, "stills", "--entry", "lab/probe.ts", "--at", "0", "--retries", "0"],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock"), LIVE_GPU_LOCK_TIMEOUT_MS: "3000" },
    },
  );

  assert.match(run.stdout, /waiting for GPU render lock[^\n]*\n[^\n]*LIVE_CHROME_SWIFTSHADER=1/, run.stderr);
});
