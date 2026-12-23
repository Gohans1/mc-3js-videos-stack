import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { meter, SHIMMER } from "../checks/frames.mjs";
import { lightingWarnings } from "../checks/lighting.ts";
import { runFilmCli } from "../film.mjs";
import { encodeChunkFrames, isNonEncoderError, NonEncoderRenderError } from "../render/encode.ts";
import { createChunkStreamStore } from "../src/chunk-stream.mjs";
import { SoundTimeline, TextTimeline } from "../src/contract.ts";
import { coerceValue } from "../src/film-engine/args.mjs";
import { registerAudioCommands } from "../src/film-engine/audio.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";
import { acquireGpuRenderLock } from "../src/gpu-lock.mjs";
import { lookdevWarnings } from "../src/lookdev-guard.mjs";
import { ownToolsWarning } from "../src/own-tools.mjs";
import { renameWithRetrySync } from "../src/safe-fs.mjs";
import { staleVideo } from "../src/stale.mjs";
import { renderIdentity, writeRenderEvidence } from "../src/video.mjs";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));
const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));
const CLI = pathToFileURL(fileURLToPath(new URL("../src/cli.mjs", import.meta.url))).href;
const TIMING_AUDIO_CLI = fileURLToPath(new URL("../src/timing-audio-cli.mjs", import.meta.url));
const WRONG_PLACE = fileURLToPath(new URL("../wrong-place.mjs", import.meta.url));
const SKILLS = fileURLToPath(new URL("../skills.mjs", import.meta.url));

const makeTempFilm = (t, prefix, pkg = {}) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const buildScene = () => () => {};\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ws3-film", "live-studio": pkg }));
  return dir;
};

test("renameWithRetrySync retries transient EPERM and chunk-stream preserves tmpPath on lock failure", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ws3-rename-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, "a.tmp");
  const dst = join(dir, "a.mp4");
  writeFileSync(src, "payload");
  let attempts = 0;
  renameWithRetrySync(src, dst, {
    maxRetries: 3,
    baseDelayMs: 1,
    _rename: (from, to) => {
      attempts++;
      if (attempts < 3) {
        const err = new Error("locked");
        err.code = "EPERM";
        throw err;
      }
      writeFileSync(to, readFileSync(from));
      rmSync(from, { force: true });
    },
  });
  assert.equal(attempts, 3);
  assert.equal(readFileSync(dst, "utf8"), "payload");

  const store = createChunkStreamStore({
    _rename: () => {
      const err = new Error("busy");
      err.code = "EBUSY";
      throw err;
    },
  });
  const dest2 = join(dir, "b.mp4");
  const rec = store.start(dest2, { target: "chunk", index: 0 });
  store.write(rec.id, 0, Buffer.from("chunk-bytes"));
  assert.throws(() => store.finish(rec.id), /busy/);
  assert.equal(existsSync(rec.tmpPath), true);
  store.abortAll();
});

test("gpu-lock recovers stale heartbeatAt and detects PID reuse via getProcessStart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ws3-gpulock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lockPath = join(dir, "gpu.lock");
  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      film: "old",
      what: "clip",
      startedAt: Date.now() - 10_000,
      heartbeatAt: Date.now() - 5_000,
      token: "old-hb",
    }),
  );
  const lock1 = await acquireGpuRenderLock({
    lockPath,
    film: "new",
    what: "stills",
    staleMs: 500,
    timeoutMs: 2000,
    pollMs: 20,
    handleSignals: false,
    log: () => {},
  });
  assert.equal(lock1.bypassed, false);
  assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).film, "new");
  lock1.release();

  writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      pidStartedAt: Date.now() - 120_000,
      film: "reused",
      what: "clip",
      startedAt: Date.now() - 1000,
      token: "old-pid",
    }),
  );
  const lock2 = await acquireGpuRenderLock({
    lockPath,
    film: "new2",
    what: "stills",
    timeoutMs: 2000,
    pollMs: 20,
    handleSignals: false,
    getProcessStart: () => Date.now(),
    log: () => {},
  });
  assert.equal(lock2.bypassed, false);
  assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).film, "new2");
  lock2.release();
});

test("render encode rethrows NonEncoderRenderError and HTTP stream errors without falling back to software", async () => {
  const fatal = new NonEncoderRenderError("WebGL context lost", "webgl");
  let attempts = 0;
  await assert.rejects(
    () =>
      encodeChunkFrames({
        first: 0,
        last: 0,
        fps: 30,
        bitrate: 500_000,
        draw: async () => ({}),
        createSample: () => ({ close() {} }),
        createPipeline: () => {
          attempts++;
          return {
            start: async () => {
              throw fatal;
            },
            add: async () => {},
            finalize: async () => new ArrayBuffer(0),
          };
        },
      }),
    (err) => err === fatal,
  );
  assert.equal(attempts, 1);

  const streamErr = Object.assign(new Error("POST /stream-write/1 failed (500)"), {
    httpStatus: 500,
    isNonEncoderError: true,
  });
  assert.equal(isNonEncoderError(streamErr), true);
  let attempts2 = 0;
  await assert.rejects(
    () =>
      encodeChunkFrames({
        first: 0,
        last: 0,
        fps: 30,
        bitrate: 500_000,
        draw: async () => ({}),
        createSample: () => ({ close() {} }),
        createPipeline: () => {
          attempts2++;
          return {
            start: async () => {},
            add: async () => {
              throw streamErr;
            },
            finalize: async () => new ArrayBuffer(0),
          };
        },
      }),
    (err) => err === streamErr,
  );
  assert.equal(attempts2, 1);
});

test("render CLI supports clean, status, --timeout hint, --res on stills, --out validation, and --chunk-seconds", (t) => {
  const dir = makeTempFilm(t, "ws3-render-cli-");
  writeFileSync(join(dir, "renders/still_1s.jpg"), "fake");
  writeFileSync(join(dir, "renders/pops.json"), "{}");

  const timeoutRes = spawnSync("bun", [RENDER, "stills", "--timeout", "5"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(timeoutRes.status, 2);
  assert.match(timeoutRes.stderr, /use --minutes <n>/);

  const badRes = spawnSync("bun", [RENDER, "stills", "--res", "720"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(badRes.status, 2);
  assert.match(badRes.stderr, /--res is 1440/);

  const badOut = spawnSync("bun", [RENDER, "poster", "1", "--out", "../escape.png"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(badOut.status, 2);
  assert.match(badOut.stderr, /--out must stay inside the film directory/);

  const badChunk = spawnSync("bun", [RENDER, "clip", "--chunk-seconds", "2"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(badChunk.status, 2);
  assert.match(badChunk.stderr, /--chunk-seconds/);

  const statusRes = spawnSync("bun", [RENDER, "status", "--json"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(statusRes.status, 0, statusRes.stderr);
  const statusJson = JSON.parse(statusRes.stdout);
  assert.equal(statusJson.film, dir.split(/[\\/]/).at(-1));
  assert.deepEqual(statusJson.draftChunks, { chunks: 0, stamped: 0 });

  const seedCleanFixture = () => {
    mkdirSync(join(dir, "renders/.prev"), { recursive: true });
    mkdirSync(join(dir, "renders/framecheck_01"), { recursive: true });
    mkdirSync(join(dir, "renders/final_spans"), { recursive: true });
    mkdirSync(join(dir, "renders/chunks"), { recursive: true });
    writeFileSync(join(dir, "renders/still_1s.jpg"), "fake");
    writeFileSync(join(dir, "renders/.prev/still_1s.jpg"), "prev");
    writeFileSync(join(dir, "renders/pops.json"), "{}");
    writeFileSync(join(dir, "renders/framecheck_01/index.json"), "{}");
    writeFileSync(join(dir, "renders/span_1-2.mp4"), "span");
    writeFileSync(join(dir, "renders/span_5-6.mp4.999.1.tmp"), "half");
    writeFileSync(join(dir, "renders/final_spans/span_3-4.mp4"), "fspan");
    writeFileSync(join(dir, "renders/chunks/c00.mp4"), "chunk");
    writeFileSync(join(dir, "renders/draft_video.mp4"), "vid");
    writeFileSync(join(dir, "renders/draft_video.srt"), "srt");
    writeFileSync(join(dir, "renders/cuts.json"), "[]");
  };
  const runClean = (...flags) => {
    const res = spawnSync("bun", [RENDER, "clean", ...flags, "--json"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };

  seedCleanFixture();
  assert.equal(runClean("--spans").ok, true);
  assert.equal(existsSync(join(dir, "renders/span_1-2.mp4")), false);
  assert.equal(existsSync(join(dir, "renders/span_5-6.mp4.999.1.tmp")), false);
  assert.equal(existsSync(join(dir, "renders/final_spans")), false);
  assert.equal(existsSync(join(dir, "renders/still_1s.jpg")), true);
  assert.equal(existsSync(join(dir, "renders/.prev")), true);
  assert.equal(existsSync(join(dir, "renders/pops.json")), true);
  assert.equal(existsSync(join(dir, "renders/framecheck_01")), true);
  assert.equal(existsSync(join(dir, "renders/draft_video.mp4")), true);

  assert.equal(runClean("--stills").ok, true);
  assert.equal(existsSync(join(dir, "renders/still_1s.jpg")), false);
  assert.equal(existsSync(join(dir, "renders/.prev")), false);
  assert.equal(existsSync(join(dir, "renders/pops.json")), true);
  assert.equal(existsSync(join(dir, "renders/framecheck_01")), true);
  assert.equal(existsSync(join(dir, "renders/chunks/c00.mp4")), true);

  writeFileSync(join(dir, "renders/still_1s.jpg"), "fake");
  assert.equal(runClean("--reviews").ok, true);
  assert.equal(existsSync(join(dir, "renders/pops.json")), false);
  assert.equal(existsSync(join(dir, "renders/framecheck_01")), false);
  assert.equal(existsSync(join(dir, "renders/still_1s.jpg")), true);
  assert.equal(existsSync(join(dir, "renders/draft_video.mp4")), true);

  seedCleanFixture();
  assert.equal(runClean().ok, true);
  assert.equal(existsSync(join(dir, "renders/still_1s.jpg")), false);
  assert.equal(existsSync(join(dir, "renders/pops.json")), false);
  assert.equal(existsSync(join(dir, "renders/span_1-2.mp4")), true);
  assert.equal(existsSync(join(dir, "renders/draft_video.mp4")), true);

  seedCleanFixture();
  assert.equal(runClean("--all").ok, true);
  for (const rel of [
    "renders/still_1s.jpg",
    "renders/.prev",
    "renders/pops.json",
    "renders/framecheck_01",
    "renders/span_1-2.mp4",
    "renders/final_spans",
    "renders/chunks",
    "renders/draft_video.mp4",
    "renders/draft_video.srt",
    "renders/cuts.json",
  ]) {
    assert.equal(existsSync(join(dir, rel)), false, `${rel} should be removed by --all`);
  }
});

test("staleVideo ignores non-picture src files, unrelated package.json edits, non-audio choices, and unused full_voice.wav", (t) => {
  const dir = makeTempFilm(t, "ws3-stale-", { soundTimeline: "src/timeline/audio.json" });
  const video = join(dir, "renders/draft_video.mp4");
  const mixed = join(dir, "renders/draft.mp4");
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ voice: false, beds: [], sfx: [] }));
  writeFileSync(video, "v");
  writeFileSync(mixed, "m");
  mkdirSync(join(dir, "assets/public/agent"), { recursive: true });
  writeFileSync(join(dir, "assets/public/agent/full_voice.wav"), "w");
  writeFileSync(join(dir, "choices.json"), JSON.stringify({ costume: { set: "blue" }, hit: { set: "soft" } }));
  const at = (rel, s) => utimesSync(join(dir, rel), s, s);
  at("package.json", 1000);
  at("src/scene.ts", 1000);
  at("src/edit.json", 1000);
  at("src/timeline/audio.json", 1000);
  at("choices.json", 1000);
  at("renders/draft_video.mp4", 2000);
  at("renders/draft.mp4", 3000);

  writeRenderEvidence(video, {
    cuts: [],
    pictureChoices: { costume: "blue" },
    liveStudioConfig: { soundTimeline: "src/timeline/audio.json" },
    chunkStamps: { 0: "s0", 1: "s1" },
  });
  writeRenderEvidence(mixed, {
    cuts: [],
    pictureInput: renderIdentity(video),
    audioChoices: { file: "choices.json", ...renderIdentity(join(dir, "choices.json")), picks: { hit: "soft" } },
  });

  writeFileSync(join(dir, "src/beats.json"), "{}");
  writeFileSync(join(dir, "src/notes.md"), "# note");
  writeFileSync(join(dir, "src/helper.test.ts"), "");
  at("src/beats.json", 5000);
  at("src/notes.md", 5000);
  at("src/helper.test.ts", 5000);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "ws3-film", scripts: { extra: "echo 1" }, "live-studio": { soundTimeline: "src/timeline/audio.json" } }),
  );
  at("package.json", 5000);
  at("assets/public/agent/full_voice.wav", 5000);
  writeFileSync(join(dir, "choices.json"), JSON.stringify({ costume: { set: "blue" }, hit: { set: "soft" }, extra: { set: "x" } }));
  at("choices.json", 5000);
  assert.equal(staleVideo(dir, "renders/draft_video.mp4"), null);
  assert.equal(staleVideo(dir, "renders/draft.mp4"), null);

  mkdirSync(join(dir, "renders/chunks"), { recursive: true });
  writeFileSync(join(dir, "renders/chunks/stamps.json"), JSON.stringify({ 0: "s0", 1: "s1-new" }));
  assert.match(staleVideo(dir, "renders/draft_video.mp4")?.message ?? "", /updated chunk/);
});

test("cliArgs supports --flag=value, -- sentinel, and --film; timing-audio-cli accepts shots", (t) => {
  const dir = makeTempFilm(t, "ws3-cli-");
  const r = spawnSync(
    process.execPath,
    [
      "-e",
      `const { cliArgs } = await import(${JSON.stringify(CLI)});
       const out = cliArgs("H", ["--shot N", "--done"], 2, ["--film=${dir.replaceAll("\\", "/")}", "--shot=3", "--", "-literal"]);
       console.log(JSON.stringify({ out, env: process.env.LIVE_PROJECT }));`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.deepEqual(parsed.out, ["--shot", "3", "-literal"]);
  assert.equal(parsed.env, dir);

  const tac = spawnSync("bun", [TIMING_AUDIO_CLI], {
    input: JSON.stringify({
      timing: {},
      duration: 4,
      shots: [{ t: 0 }, { t: 2 }],
      audio: { beds: [], sfx: [] },
      durations: {},
      voiceIntervals: [[0.5, 1.5]],
    }),
    encoding: "utf8",
  });
  assert.equal(tac.status, 0, tac.stderr);
  assert.equal(JSON.parse(tac.stdout).end, 4);
});

test("contract nullish fields, PowerShell JSON hint, and audio.mix.set narration warning", async (t) => {
  assert.equal(SoundTimeline.safeParse({ beds: [], sfx: [], narration: null }).success, true);
  assert.equal(
    TextTimeline.safeParse({
      preset: null,
      items: [{ kind: "text", from: 0, to: 1, text: "TITLE" }],
    }).success,
    true,
  );
  assert.throws(() => coerceValue("{intensity:4.59}"), /PowerShell strips quotes/);

  const dir = makeTempFilm(t, "ws3-audio-warn-", { soundTimeline: "src/timeline/audio.json" });
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ narration: "nar", beds: [], sfx: [] }),
  );
  const reg = new CommandRegistry();
  registerAudioCommands(reg);
  const ctx = await createEngineContext({ projectDir: dir, offline: true });
  const res = await reg.execute("audio.mix.set", { voiceGain: -3 }, ctx);
  assert.equal(res.ok, true);
  assert.ok(res.result.warnings?.some((w) => /voiceGain is ignored/.test(w)));
});

test("FIX-45: check --quiet, own-tools filter, lookdev-guard, frames pan/shimmer, lighting contactShade, wrong-place, film help, skills audio alias", async (t) => {
  const dir = makeTempFilm(t, "ws3-fix45-", {
    template: "real-film",
    lightsTimeline: "src/timeline/lights.json",
  });
  mkdirSync(join(dir, "tools"), { recursive: true });
  writeFileSync(join(dir, "tools/README.md"), "doc");
  writeFileSync(join(dir, "tools/data.json"), "{}");
  assert.equal(ownToolsWarning(dir, join(dir, "no-gaps.jsonl")), "");

  writeFileSync(
    join(dir, "src/scene.ts"),
    'import { bakeContactShade } from "film-stage/contact";\napplySetLight();\nvoid bakeContactShade;\n',
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({
      keys: [
        {
          id: "k0",
          t: 0,
          key: { enabled: false, intensity: 0, castShadow: false },
          world: { ambientIntensity: 0.1 },
          practicals: [
            { id: "a0", kind: "area", at: [0, 2.5, 0], intensity: 5, width: 1, height: 1 },
          ],
        },
      ],
    }),
  );
  assert.equal(lookdevWarnings(dir, { lightsTimeline: "src/timeline/lights.json" }).length, 0);
  assert.equal(lightingWarnings(dir, { lightsTimeline: "src/timeline/lights.json" }).length, 0);

  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ t: 0, preset: "studio-three-point" }] }),
  );
  const checkQuiet = spawnSync("bun", [CHECK, "--quiet"], { cwd: dir, encoding: "utf8" });
  assert.equal(checkQuiet.status, 0, checkQuiet.stderr);
  assert.match(checkQuiet.stdout, /studio:lite --detach/);
  assert.doesNotMatch(checkQuiet.stdout, /⚠/);

  assert.equal(SHIMMER, 0.01);
  const W = 16,
    H = 9;
  const m = meter(W, H);
  for (let i = 0; i < 20; i++) {
    const f = new Uint8Array(W * H * 3);
    const boost = i === 10 ? 12 : 0;
    for (let p = 0; p < W * H; p++) {
      const v = Math.min(255, ((p + i) % 2 === 0 ? 40 : 180) + boost);
      f.fill(v, p * 3, p * 3 + 3);
    }
    m.push(f);
  }
  assert.equal(
    m.report(30).faults.some((x) => x.kind === "FLASH"),
    false,
  );

  const wp = spawnSync("bun", [WRONG_PLACE, "render"], { cwd: dir, encoding: "utf8" });
  assert.equal(wp.status, 2);
  assert.doesNotMatch(wp.stderr, /&&/);

  assert.equal(await runFilmCli(["help"]), 0);

  const sk = spawnSync("bun", [SKILLS, "get", "core", "--ref", "audio", "--json"], {
    encoding: "utf8",
  });
  assert.equal(sk.status, 0, sk.stderr);
  assert.deepEqual(
    JSON.parse(sk.stdout).data.files.map((f) => f.path),
    ["references/sound.md"],
  );
});

test("a clip run that takes the lock deletes the chunk temp files of killed renders, never a living one's", (t) => {
  const dir = makeTempFilm(t, "ws3-dead-tmp-", { chrome: process.execPath });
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
  const dir = makeTempFilm(t, "ws3-lab-wait-", { chrome: process.execPath });
  mkdirSync(join(dir, "lab"));
  writeFileSync(join(dir, "lab/probe.ts"), 'import { done } from "live-studio/lab";\nawait done();\n');
  const holder = { pid: process.pid, film: "zz-holder", what: "clip", token: "t", heartbeatAt: Date.now() };
  writeFileSync(join(dir, "gpu.lock"), JSON.stringify(holder));

  const run = spawnSync(
    "bun",
    [RENDER, "stills", "--entry", "lab/probe.ts", "--at", "0", "--minutes", "0.05", "--retries", "0"],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, LIVE_GPU_LOCK: join(dir, "gpu.lock") },
    },
  );

  assert.match(run.stdout, /waiting for GPU render lock[^\n]*\n[^\n]*LIVE_CHROME_SWIFTSHADER=1/, run.stderr);
});
