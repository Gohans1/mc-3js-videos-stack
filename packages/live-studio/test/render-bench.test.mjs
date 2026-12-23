import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { accountRun, benchEnv } from "../perf/render-bench/measure.mjs";
import { comparePictures, judgePicture } from "../perf/render-bench/picture.mjs";
import { appendRow, pendingUnits, planUnits, readRows, samplesOf, turnFits } from "../perf/render-bench/plan.mjs";
import { compareTimes, judgeCase, medianInterval, weeklyHours } from "../perf/stats.mjs";

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("the interval is the exact order-statistic one, and five pairs cannot give 95 percent", () => {
  assert.equal(medianInterval([1, 2, 3, 4, 5]), null);
  assert.deepEqual(medianInterval([6, 1, 5, 2, 4, 3]), [1, 6]);
  assert.deepEqual(medianInterval([9, 1, 8, 2, 7, 3, 6, 4, 5]), [2, 8]);
});

test("a gain needs six pairs, all beyond five percent", () => {
  const base = [100, 110, 95, 120, 105, 100];
  assert.equal(compareTimes(base, [50, 57, 49, 58, 54, 51]).verdict, "faster");
  assert.equal(compareTimes(base.slice(1), [57, 49, 58, 54, 51]).verdict, "not shown");
  assert.equal(compareTimes(base, [50, 57, 49, 58, 54, 101]).verdict, "not shown");
});

const same = (value) => Array(6).fill(value);
const rows = (wallMs, cpuS, heldMs) => wallMs.map((wall, i) => ({ wallMs: wall, cpuS: cpuS[i], heldMs: heldMs[i] }));
const steady = [10, 11, 10, 12, 10, 11];
const halved = [5, 5.5, 5, 6, 5, 5.5];
const flat = rows(steady, steady, steady);
const better = rows(steady, halved, steady);
const judge = (second, over = {}) =>
  judgeCase({ first: [flat, better], second, planned: 6, picture: "same", ...over });

test("a gain seen in one set is not a word until a second set shows it too", () => {
  const once = judge(null);
  assert.equal(once.cpu.verdict, "not shown");
  assert.equal(once.needsConfirm, true);
  const confirmed = judge([flat, better]);
  assert.deepEqual([confirmed.cpu.verdict, confirmed.wall.verdict, confirmed.needsConfirm], ["less CPU", "not shown", false]);
  const denied = judge([flat, flat]);
  assert.deepEqual([denied.cpu.verdict, denied.needsConfirm], ["not shown", false]);
});

test("no word before the planned pairs are all there, and a loss needs no second set", () => {
  assert.equal(judge([flat, better], { planned: 9 }).cpu.verdict, "not shown");
  assert.equal(judge([flat, better], { planned: 9 }).needsConfirm, false);
  const worse = judgeCase({ first: [better, flat], second: null, planned: 6, picture: "same" });
  assert.deepEqual([worse.cpu.verdict, worse.needsConfirm], ["more CPU", false]);
});

test("a lock no longer taken is a gain, a lock newly taken is a loss", () => {
  const none = rows(steady, steady, same(0));
  const found = judgeCase({ first: [flat, none], second: [flat, none], planned: 6, picture: "same" });
  assert.equal(found.lock.verdict, "less lock time");
  assert.equal(judgeCase({ first: [none, flat], second: null, planned: 6, picture: "same" }).lock.verdict, "more lock time");
});

test("a picture that changed or could not be checked earns no gain and asks for no second set", () => {
  for (const picture of ["changed", "unchecked"]) {
    const found = judge([flat, better], { picture });
    assert.deepEqual([found.cpu.verdict, found.needsConfirm], ["not shown", false], picture);
  }
});

test("the weekly score resamples pairs, so load shared by both sides does not widen it", () => {
  const load = [10, 30, 12, 50, 11, 45];
  const score = weeklyHours([{ id: "x", a: load, b: load.map((s) => s * 0.5), picture: "same" }], { x: 36 });
  assert.deepEqual([score.ratio, score.lo, score.hi], [0.5, 0.5, 0.5]);
});

test("the weekly score gives a changed picture no credit, and leaves out a case one side has not measured", () => {
  const score = weeklyHours(
    [
      { id: "x", a: same(100), b: same(10), picture: "changed" },
      { id: "y", a: same(100), b: [], picture: "same" },
    ],
    { x: 36, y: 36 },
  );
  assert.deepEqual([score.a, score.b, score.missing], [1, 1, ["y"]]);
});

const cases = [{ film: "f", step: "still" }, { film: "f", step: "check" }];
const plan = () => planUnits({ cases, n: 2 });
const row = (side, { ok = true, pair = 1, rep = 0, wallMs = 5 } = {}) => ({ film: "f", step: "still", side, rep, ok, pair, wallMs });

test("a unit is a pair, the first side alternates, and a second set starts where the first ended", () => {
  assert.deepEqual(
    plan().map((u) => [u.step, u.rep, u.order.join("")]),
    [["still", 0, "ab"], ["check", 0, "ab"], ["still", 1, "ba"], ["check", 1, "ba"]],
  );
  assert.deepEqual(planUnits({ cases: [cases[0]], n: 2, from: 2 }).map((u) => u.rep), [2, 3]);
});

test("a stopped session redoes the pair it had only half of, and a torn last line is ignored", (t) => {
  const file = join(scratch(t), "runs.jsonl");
  appendRow(file, row("a"));
  writeFileSync(file, '{"film":"f","st', { flag: "a" });
  assert.equal(pendingUnits(plan(), readRows(file))[0].step, "still");
  appendRow(file, row("b"));
  assert.equal(readRows(file).length, 2, "a row written after the torn line is read");
  assert.equal(pendingUnits(plan(), readRows(file))[0].step, "check");
});

test("half a pair is never counted", () => {
  const counted = (list) => samplesOf(list, { film: "f", step: "still", side: "a" }).map((r) => r.wallMs);
  assert.deepEqual(counted([row("a"), row("b", { ok: false })]), []);
  assert.deepEqual(counted([row("a", { pair: 1 }), row("b", { pair: 2 })]), []);
  assert.deepEqual(counted([row("a", { wallMs: 9 }), row("b"), row("a", { pair: 2 })]), [9]);
});

test("a case side b failed is not measured further, a side a failure is retried once", () => {
  const still = (list) => pendingUnits(plan(), list).filter((u) => u.step === "still").map((u) => u.rep);
  assert.deepEqual(still([row("b", { ok: false })]), []);
  assert.deepEqual(still([row("a", { ok: false })]), [0, 1]);
  assert.deepEqual(still([row("a", { ok: false }), row("a", { ok: false, pair: 2 })]), [1]);
});

test("the second side takes its own turn when two like the first cannot fit under the cap", () => {
  assert.equal(turnFits(80_000, 180_000), true);
  assert.equal(turnFits(100_000, 180_000), false);
});

test("nothing a command did is subtracted: its time runs from start to file, waits are only reported", () => {
  const seen = {
    startMs: 1000,
    endMs: 9000,
    fileMs: 7000,
    tickets: [{ pid: 7, askedAt: 1500 }],
    holds: [{ pid: 7, startedAt: 5500, goneAt: 6500 }],
  };
  assert.deepEqual(accountRun(seen), { wallMs: 6000, waitMs: 4000, heldMs: 1000 });
});

test("a bench render can never bypass the GPU lock, even with its temp folder moved", () => {
  const env = benchEnv(
    { LIVE_NO_GPU_LOCK: "1", LIVE_CHROME_SWIFTSHADER: "1", CLAUDE_CODE_SESSION_ID: "s", PATH: "p" },
    { lockPath: "C:/own.lock", tmp: "C:/b/tmp", cache: "C:/b/cache", chrome: "c.exe" },
  );
  assert.equal(env.LIVE_GPU_LOCK, "C:/own.lock");
  assert.equal(env.LIVE_NO_GPU_LOCK, undefined);
  assert.equal(env.LIVE_CHROME_SWIFTSHADER, undefined);
  assert.equal(env.TEMP, "C:/b/tmp");
  assert.throws(() => benchEnv({}, { tmp: "t", cache: "c", chrome: "x" }), /lock/);
});

const tiles = (...values) => Float64Array.from(values);
const pairsOf = (refs) =>
  refs.flatMap((one, i) => refs.slice(i + 1).map((two, k) => ({ i, j: i + 1 + k, tiles: two.map((v, t) => Math.abs(v - one[t])) })));
const judgeTiles = (refs, candidate) =>
  judgePicture({ refs: refs.length, noise: pairsOf(refs), candidates: [refs.map((r) => candidate.map((v, t) => Math.abs(v - r[t])))] }).state;

test("noise in one area does not excuse a change in another", () => {
  const refs = [tiles(10, 0), tiles(12, 0), tiles(10, 0)];
  assert.equal(judgeTiles(refs, tiles(11, 0)), "same");
  assert.equal(judgeTiles(refs, tiles(11, 3)), "changed");
});

test("an area may differ by half again its own noise and no more", () => {
  const refs = [tiles(10), tiles(12), tiles(10)];
  assert.equal(judgeTiles(refs, tiles(15)), "same");
  assert.equal(judgeTiles(refs, tiles(17)), "changed");
});

test("one broken base run is thrown out instead of opening the limit", () => {
  const refs = [tiles(10), tiles(10), tiles(200), tiles(10)];
  assert.equal(judgeTiles(refs, tiles(90)), "changed");
});

test("a base that disagrees with itself everywhere cannot check anything", () => {
  assert.equal(judgeTiles([tiles(10), tiles(20), tiles(30), tiles(40)], tiles(25)), "unchecked");
  assert.equal(judgeTiles([tiles(10), tiles(10)], tiles(10)), "unchecked");
});

test("a small object gone from one corner is seen in the decoded picture", { timeout: 120_000 }, async (t) => {
  const dir = scratch(t);
  const draw = (name, filter) => {
    const file = join(dir, name);
    const made = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=gray:s=128x128", "-vf", filter, "-frames:v", "1", file]);
    assert.equal(made.status, 0, `${made.signal} ${made.error?.message} ${made.stderr}`);
    return file;
  };
  const box = draw("box.png", "drawbox=x=4:y=4:w=12:h=12:color=white:t=fill");
  const bare = draw("bare.png", "null");
  const { tiles: found } = await comparePictures(box, bare);
  assert.ok(found[0] > 10 && found.slice(1).every((v) => v === 0), String(found));
  assert.ok((await comparePictures(box, box)).tiles.every((v) => v === 0));
});
