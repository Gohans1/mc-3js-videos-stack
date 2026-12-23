import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { planUnits, readRows } from "../perf/render-bench/plan.mjs";
import { failures, FORMAT, report, reportText, rowProblems } from "../perf/render-bench/report.mjs";
import { runUnit } from "../perf/render-bench/run.mjs";

const FAKE = `
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const { acquireGpuRenderLock } = await import(process.env.FAKE_LOCK_MODULE);
const side = /_rb-(.)-/.exec(process.cwd())[1], mode = process.env.FAKE_MODE;
const edited = readFileSync("src/scene.ts", "utf8").includes("vec4(1.0");
const build = () => { let sum = 0; for (let i = 0; i < 4e8; i++) sum += i % 7; return sum; };
const draw = async () => {
  await new Promise((done) => setTimeout(done, 700));
  mkdirSync("renders", { recursive: true });
  const marked = edited && mode !== "stale";
  writeFileSync("renders/still_1s.jpg", readFileSync(marked ? process.env.FAKE_MARKED : process.env.FAKE_PLAIN));
  appendFileSync(process.env.FAKE_LOG, side + " " + existsSync(process.env.FAKE_SHARED) + "\\n");
};
const lock = () => acquireGpuRenderLock({ film: "fake", what: "still", log() {} });
if (side === "b" && mode === "stale" && edited) {
} else if (side === "b" && mode === "unlocked") {
  build();
  await draw();
} else if (side === "b" && mode === "early") {
  const got = await lock();
  build();
  await draw();
  got.release();
} else {
  build();
  const got = await lock();
  await draw();
  got.release();
}
`;

const sha = (text) => createHash("sha256").update(text).digest("hex");

const fakeBench = (t, mode) => {
  const dir = mkdtempSync(join(tmpdir(), "render-bench-run-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const home = join(dir, "home"),
    checkout = join(dir, "checkout"),
    runDir = join(home, "runs", "fake");
  for (const folder of [runDir, join(checkout, "packages"), join(home, "films/fake/src")])
    mkdirSync(folder, { recursive: true });
  for (const side of ["a", "b"]) {
    mkdirSync(join(home, "cache", side, "fake"), { recursive: true });
    writeFileSync(join(home, "cache", side, "fake", "warm"), "1");
  }
  const picture = (name, color) => {
    const file = join(dir, name);
    const made = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=${color}:s=64x64`, "-frames:v", "1", file]);
    assert.equal(made.status, 0);
    return file;
  };
  writeFileSync(join(dir, "render.mjs"), FAKE);
  const files = {
    "package.json": JSON.stringify({
      name: "fake",
      type: "module",
      scripts: { render: `bun ${join(dir, "render.mjs").replaceAll("\\", "/")}` },
    }),
    "src/scene.ts": "scene.add(lamp);\n",
  };
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(home, "films/fake", rel), text);
  Object.assign(process.env, {
    FAKE_MODE: mode,
    FAKE_LOG: join(dir, "drew.txt"),
    FAKE_SHARED: join(dir, "shared.lock"),
    FAKE_PLAIN: picture("plain.png", "gray"),
    FAKE_MARKED: picture("marked.png", "magenta"),
    FAKE_LOCK_MODULE: new URL("../src/gpu-lock.mjs", import.meta.url).href,
  });
  const sides = { a: { checkout, sha: "a".repeat(40) }, b: { checkout, sha: "b".repeat(40) } };
  const ctx = {
    home,
    runDir,
    rowsFile: join(runDir, "runs.jsonl"),
    sides,
    quick: false,
    chrome: "none",
    until: null,
    manifests: {
      fake: { files: Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, [text.length, sha(text)]])) },
    },
    films: { fake: { still: 1, anchor: "scene.add(lamp);" } },
    lockPath: process.env.FAKE_SHARED,
    say: () => {},
  };
  const measure = async (step) => {
    const [unit] = planUnits({ cases: [{ film: "fake", step }], n: 1 });
    await runUnit(ctx, unit);
    return Object.fromEntries(readRows(ctx.rowsFile).map((row) => [row.side, row]));
  };
  const drew = () => readFileSync(process.env.FAKE_LOG, "utf8").trim().split("\n");
  return { runDir, sides, measure, drew };
};

const windows = { timeout: 300_000, skip: process.platform !== "win32" };

test("every side runs wholly under the shared lock, so work done while holding its own lock is still counted", windows, async (t) => {
  const bench = fakeBench(t, "early");
  const { a, b } = await bench.measure("still-first");
  assert.deepEqual([a.ok, b.ok], [true, true], JSON.stringify([a.why, b.why]));
  assert.ok(a.cpuS > 0.5 && b.cpuS > a.cpuS / 2, `the same work is counted on both sides: a ${a.cpuS}, b ${b.cpuS}`);
  assert.deepEqual(bench.drew(), ["a true", "b true"]);
});

test("a side that draws without the lock is BROKEN: listed, exit failure, no row", windows, async (t) => {
  const bench = fakeBench(t, "unlocked");
  const { b } = await bench.measure("still-first");
  assert.match(b.why, /without taking the GPU lock/);
  const planned = [
    { film: "fake", step: "still-first" },
    { film: "fake", step: "check" },
  ];
  const config = { format: FORMAT, sides: bench.sides, planned, blocking: false, n: 6, quick: false };
  const found = await report({ runDir: bench.runDir, config });
  const text = reportText(found, "");
  assert.match(text, /fake\/still-first .*BROKEN on b: a picture was drawn without/);
  assert.match(text, /fake\/check .*no pair yet/);
  assert.deepEqual(failures(found), ["fake/still-first: BROKEN on b"]);
  assert.deepEqual(rowProblems(found), ["fake/still-first: BROKEN on b", "fake/check: 0 of 6 pairs"]);
  await assert.rejects(report({ runDir: bench.runDir, config: { ...config, format: 1 } }), /another version/);
});

test("after a one-line edit an old or unchanged picture fails the run", windows, async (t) => {
  const bench = fakeBench(t, "stale");
  const { a, b } = await bench.measure("still-edit");
  assert.match(a.why, /did not change the picture/);
  assert.match(b.why, /not written again/);
});

test("the blocking case getting slower or changing a picture fails the run like any case", () => {
  const word = (verdict) => ({ verdict });
  const blocking = { broken: 0, picture: "changed", first: word("not shown"), last: word("slower"), cpu: word("less CPU"), lock: word("not shown") };
  assert.deepEqual(failures({ cases: [], blocking }), ["blocking: changed picture", "blocking last: slower"]);
});
