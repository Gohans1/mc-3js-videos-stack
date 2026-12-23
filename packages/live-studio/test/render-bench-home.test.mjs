import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { freezeFilm } from "../perf/render-bench/films.mjs";
import { assertBenchHome, claimFolder } from "../perf/render-bench/home.mjs";

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-home-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const checkout = (dir) => {
  mkdirSync(join(dir, ".git"), { recursive: true });
  mkdirSync(join(dir, "films/white-death/voice"), { recursive: true });
  writeFileSync(join(dir, "films/white-death/voice/take.wav"), "a film nobody can get back");
  return join(dir, "films/white-death/voice/take.wav");
};

test("a bench home in a checkout is refused, and nothing in it is deleted", { timeout: 120_000 }, (t) => {
  const dir = scratch(t);
  const take = checkout(dir);
  assert.throws(() => assertBenchHome(dir), /git checkout/);
  assert.throws(() => assertBenchHome(join(dir, "films")), /git checkout/);
  assert.throws(() => freezeFilm({ home: dir, name: "white-death", spec: { from: "nothing" }, from: dir }), /git checkout/);
  const cli = fileURLToPath(new URL("../perf/render-bench.mjs", import.meta.url));
  const clean = spawnSync(process.execPath, [cli, "clean", "--all", "--home", dir], { encoding: "utf8" });
  assert.equal(clean.status, 2, clean.stdout + clean.stderr);
  assert.ok(existsSync(take));
});

test("only an empty folder or one with the bench's own mark becomes a home", (t) => {
  const dir = scratch(t);
  writeFileSync(join(dir, "photo.jpg"), "x");
  assert.throws(() => assertBenchHome(dir), /holds other files/);
  const fresh = join(dir, "home");
  assertBenchHome(fresh);
  writeFileSync(join(fresh, "runs"), "x");
  assertBenchHome(fresh);
});

test("a second bench on the same folder is refused while the first one lives", (t) => {
  const dir = scratch(t);
  const release = claimFolder(dir);
  assert.throws(() => claimFolder(dir), /another render-bench/);
  release();
  claimFolder(dir)();
  writeFileSync(join(dir, "_rb.pid"), "999999999");
  claimFolder(dir)();
});
