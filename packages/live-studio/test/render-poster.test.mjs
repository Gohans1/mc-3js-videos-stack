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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const STUDIO = join(dirname(fileURLToPath(import.meta.url)), "..");

test("a poster render that fails leaves no old poster under the name it was asked for", (t) => {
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
  for (const name of ["poster_1s.png", "poster_3s.png"]) {
    writeFileSync(join(dir, "renders", name), `old ${name}`);
  }

  const run = spawnSync(
    "bun",
    [join(STUDIO, "render.mjs"), "poster", "--at", "1", "--retries", "0"],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock") },
    },
  );

  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.equal(existsSync(join(dir, "renders/poster_1s.png")), false);
  assert.equal(readFileSync(join(dir, "renders/.prev/poster_1s.png"), "utf8"), "old poster_1s.png");
  assert.equal(existsSync(join(dir, "renders/poster_3s.png")), true);
});
