import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as THREE from "three";

import { MC } from "../../../scripts/test/mc.ts";
import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";
import { readFaults, sizeFaults } from "../src/readable.mjs";
import { runWithGpuRetries } from "../src/render-retry.mjs";

const STUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const RENDER_CLI = join(STUDIO_DIR, "render.mjs");
const CHECK_CLI = join(STUDIO_DIR, "check.mjs");

const makeFilm = (t, notes) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "notes"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
  writeFileSync(
    join(dir, "notes/notes.jsonl"),
    notes.map((n) => JSON.stringify(n) + "\n").join(""),
  );
  return dir;
};

const run = (program, dir, args) =>
  spawnSync(program, args, {
    cwd: dir,
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      LIVE_GPU_LOCK: join(dir, "gpu.lock"),
      LIVE_PROJECT: dir,
      MC_LESSONS: join(dir, "no-lessons"),
    },
  });
const runCli = (script, dir, args) => run("bun", dir, [script, ...args]);
const runNote = (dir, args) => run(MC, dir, ["note", ...args]);
const runNotes = (dir, args) => run(MC, dir, ["notes", ...args]);

test("acquireGpuRenderLock writes metadata, supports bypass and LIVE_NO_GPU_LOCK, recovers dead-PID locks, and serializes holders", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");

  const first = await acquireGpuRenderLock({ lockPath, film: "alpha", what: "stills" });
  assert.equal(first.bypassed, false);
  assert.equal(first.lockPath, lockPath);
  const payload = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(payload.pid, process.pid);
  assert.equal(payload.film, "alpha");
  assert.equal(payload.what, "stills");
  assert.equal(typeof payload.token, "string");
  first.release();
  assert.equal(existsSync(lockPath), false);

  const byFlag = await acquireGpuRenderLock({ lockPath, bypass: true });
  assert.equal(byFlag.bypassed, true);
  assert.equal(byFlag.lockPath, null);
  assert.equal(existsSync(lockPath), false);

  const prevEnv = process.env.LIVE_NO_GPU_LOCK;
  process.env.LIVE_NO_GPU_LOCK = "1";
  try {
    const byEnv = await acquireGpuRenderLock({ lockPath, film: "beta" });
    assert.equal(byEnv.bypassed, true);
    assert.equal(byEnv.lockPath, null);
    assert.equal(existsSync(lockPath), false);
  } finally {
    if (prevEnv === undefined) delete process.env.LIVE_NO_GPU_LOCK;
    else process.env.LIVE_NO_GPU_LOCK = prevEnv;
  }

  writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999999999, film: "crashed", what: "clip", startedAt: Date.now(), token: "stale" }),
  );
  const recovered = await acquireGpuRenderLock({
    lockPath,
    film: "recovered",
    what: "poster",
    isAlive: (pid) => pid === process.pid,
  });
  const recoveredPayload = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(recoveredPayload.pid, process.pid);
  assert.equal(recoveredPayload.film, "recovered");
  recovered.release();

  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => other.kill());
  writeFileSync(lockPath, JSON.stringify({ pid: other.pid, film: "first", what: "clip" }));
  const logs = [];
  let secondReady = false;
  const waiter = acquireGpuRenderLock({
    lockPath,
    film: "second",
    what: "stills",
    pollMs: 10,
    timeoutMs: 3000,
    log: (msg) => logs.push(msg),
  }).then((h) => {
    secondReady = true;
    return h;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(secondReady, false);
  assert.match(logs[0] ?? "", /waiting for GPU render lock \(held by pid \d+ film first clip\)/);

  unlinkSync(lockPath);
  const second = await waiter;
  assert.equal(secondReady, true);
  assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).film, "second");
  second.release();
  assert.equal(existsSync(lockPath), false);
});

test("readable sizeFaults and readFaults catch 9:16 horizontal overflow while allowing wrapped 9:16 and wide 16:9 lines", () => {
  const longLine = "This single line subtitle is definitely too wide for portrait";
  const shortWrapped = "Line one short\nLine two short";
  const heard = { from: 0, to: 10 };

  const overflow = sizeFaults({ text: longLine, size: 56 }, "9:16");
  assert.equal(overflow.length, 1);
  assert.match(overflow[0], /clip off the sides of a 9:16 frame/);
  assert.equal(readFaults({ text: longLine, size: 56, from: 0, to: 10 }, heard, "9:16").length, 1);

  assert.deepEqual(sizeFaults({ text: shortWrapped, size: 56 }, "9:16"), []);
  assert.deepEqual(readFaults({ text: shortWrapped, size: 56, from: 0, to: 10 }, heard, "9:16"), []);

  assert.deepEqual(sizeFaults({ text: longLine, size: 56 }, "16:9"), []);
  assert.deepEqual(readFaults({ text: longLine, size: 56, from: 0, to: 10 }, heard, "16:9"), []);
});

test("notes CLI supports --grep and --state claimed, and note CLI supports multi-ID claim/release and list redirect", (t) => {
  const dir = makeFilm(t, [
    {
      id: "alpha1",
      t: 1,
      time: "00:01.000",
      shot: 0,
      text: "Fix cabinet glass glare",
      at: "2026-12-01T10:00:00Z",
    },
    {
      id: "beta2",
      t: 2,
      time: "00:02.000",
      shot: 1,
      text: "Desk phone floats slightly",
      state: "fixing",
      claimedAt: "2026-12-01T10:05:00Z",
      at: "2026-12-01T10:01:00Z",
    },
    {
      id: "gamma3",
      t: 3,
      time: "00:03.000",
      shot: 2,
      text: "Campfire spark glow looks good",
      state: "open",
      fixes: [{ what: "Matched sparks", at: "2026-12-01T10:06:00Z" }],
      at: "2026-12-01T10:02:00Z",
    },
  ]);

  const listAlias = runNote(dir, ["list", "--json"]);
  assert.equal(listAlias.status, 0, listAlias.stderr);
  assert.deepEqual(
    JSON.parse(listAlias.stdout).notes.map((n) => n.id),
    ["alpha1", "beta2", "gamma3"],
  );

  const grepHit = runNotes(dir, ["--grep", "GLARE", "--json"]);
  assert.equal(grepHit.status, 0, grepHit.stderr);
  assert.deepEqual(
    JSON.parse(grepHit.stdout).notes.map((n) => n.id),
    ["alpha1"],
  );

  const grepFixHit = runNotes(dir, ["--grep", "matched sparks", "--json"]);
  assert.equal(grepFixHit.status, 0, grepFixHit.stderr);
  assert.deepEqual(
    JSON.parse(grepFixHit.stdout).notes.map((n) => n.id),
    ["gamma3"],
  );

  const claimed = runNotes(dir, ["--state", "claimed", "--json"]);
  assert.equal(claimed.status, 0, claimed.stderr);
  assert.deepEqual(
    JSON.parse(claimed.stdout).notes.map((n) => n.id),
    ["beta2"],
  );

  const multiClaim = runNote(dir, ["claim", "1", "#3"]);
  assert.equal(multiClaim.status, 0, multiClaim.stdout + multiClaim.stderr);
  const afterClaim = JSON.parse(runNotes(dir, ["--state", "claimed", "--json"]).stdout).notes.map(
    (n) => n.id,
  );
  assert.deepEqual(afterClaim, ["alpha1", "beta2", "gamma3"]);

  const multiRelease = runNote(dir, ["release", "alpha1", "2"]);
  assert.equal(multiRelease.status, 0, multiRelease.stdout + multiRelease.stderr);
  const stillClaimed = JSON.parse(runNotes(dir, ["--state", "claimed", "--json"]).stdout).notes.map(
    (n) => n.id,
  );
  assert.deepEqual(stillClaimed, ["gamma3"]);
});

test("acquireGpuRenderLock serializes concurrent stale-lock recovery and times out cleanly when stale lock cannot be removed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-race-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const lockPath = join(dir, "gpu.lock");
  writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999999999, film: "dead", what: "clip", startedAt: Date.now(), token: "stale" }),
  );

  let active = 0;
  let maxActive = 0;
  const order = [];
  const runRacer = async (film) => {
    const handle = await acquireGpuRenderLock({
      lockPath,
      film,
      what: "stills",
      pollMs: 10,
      timeoutMs: 3000,
      isAlive: (pid) => pid === process.pid,
    });
    active++;
    maxActive = Math.max(maxActive, active);
    order.push(film);
    const held = JSON.parse(readFileSync(lockPath, "utf8"));
    assert.equal(held.film, film);
    await new Promise((resolve) => queueMicrotask(resolve));
    active--;
    handle.release();
  };

  await Promise.all([runRacer("racer-1"), runRacer("racer-2")]);
  assert.equal(maxActive, 1);
  assert.equal(order.length, 2);
  assert.equal(existsSync(lockPath), false);

  const stuckLock = join(dir, "stuck.lock");
  writeFileSync(
    stuckLock,
    JSON.stringify({ pid: 999999999, film: "stuck", what: "clip", startedAt: Date.now(), token: "stale" }),
  );
  mkdirSync(`${stuckLock}.reap`);
  await assert.rejects(
    () =>
      acquireGpuRenderLock({
        lockPath: stuckLock,
        film: "waiter",
        what: "stills",
        pollMs: 10,
        timeoutMs: 40,
        isAlive: () => false,
      }),
    /timed out waiting for GPU render lock.*held by pid 999999999 film stuck/,
  );
});

test("render CLI validates --pops-out confinement, pops flag target compatibility, and --views separator hint", (t) => {
  const dir = makeFilm(t, []);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": {} }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));

  const escapeOut = runCli(RENDER_CLI, dir, ["stills", "--check", "pops", "--pops-out", "../escape.json"]);
  assert.equal(escapeOut.status, 2, escapeOut.stdout + escapeOut.stderr);
  assert.match(escapeOut.stderr, /must stay inside the film directory/);

  for (const args of [["clip"], ["poster", "--at", "1"]]) {
    for (const [flag, val] of [
      ["--pops-out", "renders/p.json"],
      ["--ignore-bones", "Head"],
      ["--ignore-actors", "hero"],
    ]) {
      const bad = runCli(RENDER_CLI, dir, [...args, flag, val]);
      assert.equal(bad.status, 2, bad.stdout + bad.stderr);
      assert.match(bad.stderr, new RegExp(`${flag} is for render stills`));
    }
  }

  for (const flag of ["--ignore-bones", "--ignore-actors"]) {
    const bad = runCli(RENDER_CLI, dir, ["final", flag, "hero"]);
    assert.equal(bad.status, 2, bad.stdout + bad.stderr);
    assert.match(bad.stderr, new RegExp(`${flag} is for render stills; final takes --accept-pops <names>`));
  }

  const pipeViews = runCli(RENDER_CLI, dir, ["stills", "--views", "a:1,2,3,4,5,6,50|b:1,2,3,4,5,6,50"]);
  assert.equal(pipeViews.status, 2, pipeViews.stdout + pipeViews.stderr);
  assert.match(pipeViews.stderr, /separate multiple views with ";" not "\|"/);
});

test("popsCheck filters cfg.pops ignoreBones and ignoreActors to zero ERROR lines and references custom out path", async () => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async () => new Response();
  try {
    const { popsCheck } = await import("../render/pops.ts");
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshBasicMaterial());
    floor.position.set(0, -0.1, 0);
    scene.add(floor);

    const walker = new THREE.Group();
    walker.name = "walker";
    walker.soleNow = (_side, out) => out.set(walker.position.x, 0, 0);
    scene.add(walker);

    const hero = new THREE.Group();
    hero.name = "hero";
    const spine = new THREE.Bone();
    spine.name = "mixamorigSpine";
    const head = new THREE.Bone();
    head.name = "mixamorigHead";
    spine.add(head);
    hero.add(spine);
    scene.add(hero);

    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 1.5, 6);
    camera.lookAt(0, 0.5, 0);
    const draw = (t) => {
      walker.position.x = t;
      walker.rotation.y = t < 0.5 ? 0 : Math.PI;
      spine.rotation.y = t * 0.2;
      head.rotation.y = t < 0.5 ? 0 : Math.PI;
    };
    draw.tools = { scene, camera, objects: [walker, hero] };

    const filtered = await popsCheck(draw, [], [], Infinity, {
      pops: {
        ignoreBones: ["head"],
        ignoreActors: ["walker"],
        out: "renders/custom-pops.json",
      },
    })("", 0, 1);
    const filteredText = filtered.join("\n");
    assert.doesNotMatch(filteredText, /^ERROR/m);
    assert.match(filteredText, /ignored .* via --ignore-bones\/--ignore-actors/);
    assert.match(filteredText, /no pops, no planted sole sliding/);

    const unfiltered = await popsCheck(draw, [], [], Infinity, {
      pops: { ignoreBones: [], ignoreActors: [], out: "renders/custom-pops.json" },
    })("", 0, 1);
    const unfilteredText = unfiltered.join("\n");
    assert.match(unfilteredText, /ERROR pops:.*\(renders\/custom-pops\.json;/);
    assert.doesNotMatch(unfilteredText, /renders\/pops\.json/);
  } finally {
    globalThis.fetch = fetchBefore;
    if (windowBefore === undefined) delete globalThis.window;
    else globalThis.window = windowBefore;
  }
});

test("check.mjs warns when audio.json drive exceeds DRIVE_MAX of 6 dB", (t) => {
  const dir = makeFilm(t, []);
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", soundVault: false } }),
  );
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5, beats: {}, voice: { edits: {}, warp: [] } }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ lufs: -14, drive: 7, voice: false, beds: [], sfx: [] }),
  );

  const res = runCli(CHECK_CLI, dir, ["--json"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.ok, true);
  assert.ok(report.warnings.some((w) => /drive \+7 dB.*keep drive 0-6/.test(w)));
});

test("the GPU lock and the shared shader cache stay put when TEMP differs between shells", () => {
  const load = (file) => JSON.stringify(pathToFileURL(join(STUDIO_DIR, "src", file)).href);
  const code = `const lock = await import(${load("gpu-lock.mjs")});
const chrome = await import(${load("chrome-profile.mjs")});
console.log(JSON.stringify([lock.defaultGpuLockPath(), chrome.defaultChromeCacheRoot()]));`;
  const pathsWithTemp = (temp) => {
    const res = spawnSync(process.execPath, ["-e", code], {
      encoding: "utf8",
      timeout: 180000,
      env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, LIVE_GPU_LOCK: "", LIVE_CHROME_CACHE_DIR: "" },
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  assert.deepEqual(pathsWithTemp(join(STUDIO_DIR, "temp-a")), pathsWithTemp(join(STUDIO_DIR, "temp-b")));
});

test("a retry does not report its own lock as the holder it waits for", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gpu-lock-retry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");
  const said = [];
  const result = await runWithGpuRetries({
    retryDelayMs: 0,
    acquireLock: ({ queuedAt }) =>
      acquireGpuRenderLock({ lockPath, queuedAt, pollMs: 10, log: (line) => said.push(line) }),
    runAttempt: (_, attempt) => (attempt ? {} : { transientError: "CONTEXT_LOST" }),
  });
  assert.equal(result.retriesUsed, 1);
  assert.deepEqual(said, []);
});
