import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { sharedChangeWarning } from "../src/shared-changes.mjs";
import { workspacePackageSources } from "../src/workspace.mjs";

const HOUR = 3600;

test("shared code edited after the film's last render is named, uncommitted edits marked", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "shared-changes-"));
  t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(r.status, 0, r.stderr);
  };
  const now = Date.now() / 1000;
  const put = (rel, text, at) => {
    const file = join(repo, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, at, at);
  };
  const stage = "packages/film-stage/src";
  put(`${stage}/sky.ts`, "a", now - 3 * HOUR);
  put(`${stage}/old.ts`, "a", now - 3 * HOUR);
  put(`${stage}/merged.ts`, "a", now - 3 * HOUR);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "base");

  const film = join(repo, "films/one");
  const warning = () =>
    sharedChangeWarning({ repo, dirs: [join(repo, stage)], files: [], renders: join(film, "renders") });
  assert.equal(warning(), null);

  put("films/one/renders/still_1s.jpg", "picture", now - 2 * HOUR);
  assert.equal(warning(), null);

  put(`${stage}/merged.ts`, "a", now - HOUR);
  put(`${stage}/sky.ts`, "b", now - HOUR);
  put(`${stage}/sky.test.ts`, "b", now - HOUR);
  const index = readFileSync(join(repo, ".git/index"));
  const said = warning();
  assert.deepEqual(readFileSync(join(repo, ".git/index")), index);
  assert.match(said, /film-stage\/src\/sky\.ts \(uncommitted\).*film-stage\/src\/merged\.ts/);
  assert.doesNotMatch(said, /old\.ts|sky\.test\.ts|merged\.ts \(uncommitted\)/);

  put("films/one/renders/draft_video.mp4", "picture", now);
  assert.equal(warning(), null);
  put("films/one/renders/.code-read", String((now - 2 * HOUR) * 1000), now);
  assert.match(warning(), /sky\.ts/);
});

test("a package no film can import is not watched", () => {
  const watched = workspacePackageSources().map((dir) => dir.replaceAll("\\", "/"));
  assert.ok(watched.some((dir) => dir.endsWith("packages/film-stage/src")));
  assert.deepEqual(
    watched.filter((dir) => /packages\/(?:camera-lab|script-desk)\/src$/.test(dir)),
    [],
  );
});
