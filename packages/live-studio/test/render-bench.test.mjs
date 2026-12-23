import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { accountRun, benchEnv } from "../perf/render-bench/measure.mjs";
import { judgePicture } from "../perf/render-bench/picture.mjs";
import { appendRow, pendingUnits, planUnits, readRows, samplesOf, turnFits } from "../perf/render-bench/plan.mjs";
import { compareTimes, judgeCase, weeklyHours } from "../perf/stats.mjs";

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

const plan = () => planUnits({ films: ["f"], cases: ["still", "check"], n: 2 });

test("a unit is a pair, and which side goes first alternates by repetition, the blocking case too", () => {
  const units = planUnits({ films: ["f", "g"], cases: ["check"], n: 2, blocking: true });
  for (const film of ["f", "blocking"])
    assert.deepEqual(
      units.filter((u) => u.film === film).map((u) => u.order.join("")),
      ["ab", "ba"],
    );
});

const row = (side, { ok = true, ownMs = 5, pair = 1 } = {}) => ({ film: "f", step: "still", side, rep: 0, ok, ownMs, pair });

test("a stopped session redoes the pair it had only half of, and a torn last line is ignored", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "runs.jsonl");
  appendRow(file, row("a"));
  writeFileSync(file, '{"film":"f","st', { flag: "a" });
  assert.equal(pendingUnits(plan(), readRows(file))[0].step, "still");
  appendRow(file, row("b"));
  assert.equal(readRows(file).length, 2, "a row written after the torn line is read");
  assert.equal(pendingUnits(plan(), readRows(file))[0].step, "check");
});

test("half a pair is never counted: the partner failed, is missing, or ran in another turn", () => {
  const counted = (rows) => samplesOf(rows, { film: "f", step: "still", side: "a" }).map((r) => r.ownMs);
  assert.deepEqual(counted([row("a"), row("b", { ok: false })]), []);
  assert.deepEqual(counted([row("a")]), []);
  assert.deepEqual(counted([row("a", { pair: 1 }), row("b", { pair: 2 })]), []);
  const redone = [row("a", { ownMs: 9 }), row("b"), row("a", { pair: 2 })];
  assert.deepEqual(counted(redone), [9]);
});

test("a pair that failed in two turns is given up, not retried for ever", () => {
  const units = plan();
  const once = [row("a", { ok: false }), row("b", { ok: false })];
  assert.equal(pendingUnits(units, once)[0], units[0]);
  assert.notEqual(pendingUnits(units, [...once, row("b", { ok: false, pair: 2 })])[0], units[0]);
});

test("the second side takes its own turn when two like the first cannot fit under the cap", () => {
  assert.equal(turnFits(80_000, 180_000), true);
  assert.equal(turnFits(100_000, 180_000), false);
});

const runs = (wall, cpu, lock) => wall.map((ownMs, i) => ({ ownMs, cpuS: cpu[i], heldMs: lock[i] }));
const noisyWall = [100, 300, 100, 300, 100];
const otherNoise = [300, 100, 300, 100, 300];
const steady = [10, 11, 10, 12, 10];
const halved = [5, 5.5, 5, 6, 5];

test("a CPU gain under noisy wall time is called less CPU, never faster", () => {
  const found = judgeCase(runs(noisyWall, steady, steady), runs(otherNoise, halved, steady), "same");
  assert.deepEqual(
    [found.wall.verdict, found.cpu.verdict, found.lock.verdict],
    ["not shown", "less CPU", "not shown"],
  );
});

test("a render that no longer takes the lock counts as less lock time", () => {
  const none = [0, 0, 0, 0, 0];
  const found = judgeCase(runs(steady, steady, steady), runs(steady, steady, none), "same");
  assert.equal(found.lock.verdict, "less lock time");
  assert.equal(found.lock.ratio, 0);
  const taken = judgeCase(runs(steady, steady, none), runs(steady, steady, steady), "same");
  assert.equal(taken.lock.verdict, "more lock time");
});

test("a changed picture withholds every gain but still reports a loss", () => {
  const gain = judgeCase(runs(steady, steady, steady), runs(halved, halved, halved), "changed");
  assert.deepEqual([gain.wall.verdict, gain.cpu.verdict, gain.lock.verdict], ["not shown", "not shown", "not shown"]);
  const loss = judgeCase(runs(halved, halved, halved), runs(steady, steady, steady), "changed");
  assert.deepEqual([loss.wall.verdict, loss.cpu.verdict, loss.lock.verdict], ["slower", "more CPU", "more lock time"]);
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
