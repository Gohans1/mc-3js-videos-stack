import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { accountRun, benchEnv } from "../perf/render-bench/measure.mjs";
import { judgePicture } from "../perf/render-bench/picture.mjs";
import { appendRow, pendingUnits, planUnits, readRows, samplesOf } from "../perf/render-bench/plan.mjs";
import { compareTimes, weeklyHours } from "../perf/stats.mjs";

test("a speed-up beyond the spread of five pairs is shown, with its ratio inside the interval", () => {
  const result = compareTimes([100, 110, 95, 120, 105], [50, 57, 49, 58, 54]);
  assert.equal(result.verdict, "faster");
  assert.ok(result.lo <= result.ratio && result.ratio <= result.hi && result.hi < 0.95, JSON.stringify(result));
});

test("a slow-down beyond the spread is called slower", () => {
  assert.equal(compareTimes([50, 57, 49, 58, 54], [100, 110, 95, 120, 105]).verdict, "slower");
});

test("noise that goes both ways, a tiny gain and too few pairs are all not shown", () => {
  assert.equal(compareTimes([100, 100, 100, 100, 100], [60, 150, 90, 130, 80]).verdict, "not shown");
  assert.equal(compareTimes([100, 100, 100, 100, 100], [98, 97, 98, 97, 98]).verdict, "not shown");
  assert.equal(compareTimes([100, 100, 100, 100], [50, 50, 50, 50]).verdict, "not shown");
});

test("a pair with a missing side is left out of the ratio", () => {
  const result = compareTimes([100, 100, null, 100, 100, 100], [50, 50, 50, null, 50, 50]);
  assert.equal(result.n, 4);
});

const same = { max: 0, count: 0 };

test("an output inside the case's own noise keeps the same picture, and a second noisy outcome matches its nearest run", () => {
  const noise = [same, { max: 15, count: 297 }, { max: 15, count: 297 }];
  const nearOne = [{ max: 15, count: 297 }, { max: 15, count: 290 }, same];
  assert.equal(judgePicture({ noise, candidates: [nearOne] }).state, "same");
});

test("an output that differs from every reference run by more than the noise is a changed picture", () => {
  const exact = [same, same, same];
  const off = [
    { max: 1, count: 3 },
    { max: 1, count: 3 },
    { max: 1, count: 3 },
  ];
  assert.equal(judgePicture({ noise: exact, candidates: [off] }).state, "changed");
});

test("the noise is not judged before the reference side has three runs", () => {
  assert.equal(judgePicture({ noise: [same], candidates: [[same, same]] }).state, "unchecked");
});

test("the weekly score gives a changed picture no credit but still counts it when it got slower", () => {
  const cases = [
    { id: "x", a: [100, 100, 100, 100, 100], b: [10, 10, 10, 10, 10], picture: "changed" },
    { id: "y", a: [10, 10, 10, 10, 10], b: [20, 20, 20, 20, 20], picture: "changed" },
  ];
  const score = weeklyHours(cases, { x: 36, y: 360 });
  assert.equal(score.a, 2);
  assert.equal(score.b, 3);
});

test("a case missing on one side is named and kept out of both sides of the score", () => {
  const score = weeklyHours(
    [
      { id: "x", a: [100], b: [50], picture: "same" },
      { id: "y", a: [100], b: [], picture: "same" },
    ],
    { x: 36, y: 36 },
  );
  assert.deepEqual([score.a, score.b, score.missing], [1, 0.5, ["y"]]);
});

const STEPS = { stills: ["first", "again"], check: ["check"] };
const plan = () => planUnits({ films: ["f"], sequences: ["stills", "check"], n: 2 });

test("the two sides run interleaved ABBA, the blocking case too", () => {
  const units = planUnits({ films: ["f", "g"], sequences: ["check"], n: 2, blocking: true });
  for (const film of ["f", "blocking"])
    assert.deepEqual(
      units.filter((u) => u.film === film).map((u) => u.side),
      ["a", "b", "b", "a"],
    );
});

test("a stopped session goes on at the first unit that is not whole, and a torn last line is ignored", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "runs.jsonl");
  const row = (side, step, ok = true) => ({ film: "f", sequence: "stills", side, rep: 0, step, ok, ownMs: 5 });
  appendRow(file, row("a", "first"));
  appendRow(file, row("a", "again"));
  appendRow(file, row("b", "first"));
  writeFileSync(file, '{"film":"f","sequ', { flag: "a" });
  const next = pendingUnits(plan(), readRows(file), STEPS)[0];
  assert.deepEqual([next.side, next.rep, next.sequence], ["b", 0, "stills"]);
  appendRow(file, row("b", "again"));
  assert.equal(readRows(file).length, 4, "a row written after the torn line is read");
});

test("a unit that failed twice is given up, not retried for ever", () => {
  const failed = { film: "f", sequence: "stills", side: "a", rep: 0, step: "first", ok: false };
  const units = plan();
  assert.equal(pendingUnits(units, [failed], STEPS)[0], units[0]);
  assert.notEqual(pendingUnits(units, [failed, failed], STEPS)[0], units[0]);
});

test("a rerun unit replaces its earlier samples", () => {
  const row = (ownMs) => ({ film: "f", sequence: "stills", side: "a", rep: 1, step: "first", ok: true, ownMs });
  assert.deepEqual(samplesOf([row(9), row(5)], { film: "f", step: "first", side: "a" }).map((r) => r.ownMs), [5]);
});

test("the wait in the GPU queue is not counted as our time, and is reported", () => {
  const seen = {
    startMs: 1000,
    endMs: 61000,
    fileMs: 59000,
    tickets: [{ pid: 7, askedAt: 11000 }],
    holds: [{ pid: 7, startedAt: 41000, goneAt: 60000 }],
  };
  assert.deepEqual(accountRun(seen), { wallMs: 58000, waitMs: 30000, heldMs: 19000, ownMs: 28000 });
});

test("a retry that keeps its first place in the queue does not count the first attempt as waiting", () => {
  const seen = {
    startMs: 0,
    endMs: 50000,
    fileMs: null,
    tickets: [],
    holds: [
      { pid: 7, askedAt: 1000, startedAt: 11000, goneAt: 21000 },
      { pid: 7, askedAt: 1000, startedAt: 26000, goneAt: 49000 },
    ],
  };
  assert.deepEqual(accountRun(seen), { wallMs: 50000, waitMs: 15000, heldMs: 33000, ownMs: 35000 });
});

test("a bench render can never bypass the shared GPU lock, even with its temp folder moved", () => {
  const env = benchEnv(
    { LIVE_NO_GPU_LOCK: "1", LIVE_CHROME_SWIFTSHADER: "1", CLAUDE_CODE_SESSION_ID: "s", PATH: "p" },
    { lockPath: "C:/shared.lock", tmp: "C:/b/tmp", cache: "C:/b/cache", chrome: "c.exe" },
  );
  assert.equal(env.LIVE_GPU_LOCK, "C:/shared.lock");
  assert.equal(env.LIVE_NO_GPU_LOCK, undefined);
  assert.equal(env.LIVE_CHROME_SWIFTSHADER, undefined);
  assert.equal(env.TEMP, "C:/b/tmp");
  assert.throws(() => benchEnv({}, { tmp: "t", cache: "c", chrome: "x" }), /lock/);
});
