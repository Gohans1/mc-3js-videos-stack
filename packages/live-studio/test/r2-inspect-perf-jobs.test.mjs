import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { createActivity } from "../src/activity.mjs";
import { createApi } from "../src/api.mjs";
import { openFilm } from "../src/film.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";
import { isProcessAlive } from "../src/safe-fs.mjs";

const cleanup = [];

const makeInspectFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "r2-inspect-film-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "r2-inspect-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        soundTimeline: "src/timeline/audio.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 12, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([{ id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 }]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "s0", t: 0, name: "Shot A" },
      { id: "s1", t: 4, name: "Flash Shot" },
      { id: "s2", t: 4.05, name: "Shot B" },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      preset: "zack-d-films",
      items: [
        { id: "t0", kind: "text", track: 0, from: 1, to: 4, text: "First" },
        { id: "t1", kind: "text", track: 0, from: 3, to: 6, text: "Overlaps First" },
        { id: "t2", kind: "text", track: 0, from: 8, to: 8.04, text: "Flash text" },
        { id: "t3", kind: "text", track: 1, from: 1, to: 4, text: "Different track ok" },
      ],
    }),
  );
  writeFileSync(join(dir, "src/timeline/lights.json"), JSON.stringify({ keys: [{ id: "l0", t: 0, preset: "studio-three-point" }] }));
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  return dir;
};

afterEach(() => {
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
});

describe("inspect.{gaps,overlaps,flashFrames,schema,revision} and inspect.health chunk probe", () => {
  test("detects gaps, same-track overlaps, flash frames, machine-readable schemas, and project revisions", async () => {
    const dir = makeInspectFilm();
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const gaps = await run("inspect.gaps", { lanes: ["text"], minGapSec: 0.5 });
    expect(gaps.ok).toBe(true);
    expect(gaps.result.gaps).toEqual([
      { doc: "text", from: 0, to: 1, duration: 1 },
      { doc: "text", from: 6, to: 8, duration: 2 },
    ]);

    const overlaps = await run("inspect.overlaps", { lanes: ["text"] });
    expect(overlaps.ok).toBe(true);
    expect(overlaps.result.count).toBe(1);
    expect(overlaps.result.overlaps[0]).toMatchObject({ doc: "text", track: 0, from: 3, to: 4 });

    const flash = await run("inspect.flashFrames", { lanes: ["shots", "text"], minFrames: 3, fps: 30 });
    expect(flash.ok).toBe(true);
    expect(flash.result.flashFrames.some((f) => f.doc === "shots" && f.id === "s1")).toBe(true);
    expect(flash.result.flashFrames.some((f) => f.doc === "text" && f.id === "t2")).toBe(true);

    const camSchema = await run("inspect.schema", { doc: "cam" });
    expect(camSchema.ok).toBe(true);
    expect(camSchema.result.schema.type).toBe("array");
    expect(camSchema.result.schema.items.fields.color.enum).toEqual(["amber", "blue", "green", "pink"]);
    expect(camSchema.result.schema.items.fields.motion.enum).toContain("hold");

    const allSchemas = await run("inspect.schema", {});
    expect(allSchemas.ok).toBe(true);
    expect(allSchemas.result.docs.timing.fields.speeds.items.fields.rate.min).toBe(0.1);
    expect(allSchemas.result.docs.timing.fields.speeds.items.fields.rate.max).toBe(10);

    const rev1 = await run("inspect.revision", {});
    expect(rev1.ok).toBe(true);
    expect(rev1.result.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(rev1.result.docs.cam.exists).toBe(true);

    await run("cam.edit", { id: "c0", fov: 35 });
    const rev2 = await run("inspect.revision", {});
    expect(rev2.result.revision).not.toBe(rev1.result.revision);
  });

  test("inspect.health detects missing numbered sequence frames and render chunks", async () => {
    const dir = makeInspectFilm();
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    expect((await run("inspect.health", {})).ok).toBe(true);

    mkdirSync(join(dir, "renders/seq"), { recursive: true });
    writeFileSync(join(dir, "renders/seq/frame_0000.png"), "PNG");
    writeFileSync(join(dir, "renders/seq/frame_0001.png"), "PNG");
    writeFileSync(join(dir, "renders/seq/frame_0003.png"), "PNG");

    mkdirSync(join(dir, "renders/chunks"), { recursive: true });
    writeFileSync(join(dir, "renders/chunks/chunk_0.mp4"), "MP4");
    writeFileSync(join(dir, "renders/chunks/chunk_2.mp4"), "MP4");

    const bad = await run("inspect.health", {});
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe("MISSING_RENDER_CHUNKS");
    expect(bad.result.missingRenderChunks.length).toBe(2);
    expect(bad.result.missingRenderChunks.some((m) => m.kind === "sequence-frame-gap" && m.missingIndices.includes(2))).toBe(true);
    expect(bad.result.missingRenderChunks.some((m) => m.kind === "render-chunk-gap" && m.missingIndices.includes(1))).toBe(true);

    writeFileSync(join(dir, "renders/seq/frame_0002.png"), "PNG");
    writeFileSync(join(dir, "renders/chunks/chunk_1.mp4"), "MP4");
    const fixed = await run("inspect.health", {});
    expect(fixed.ok).toBe(true);
    expect(fixed.result.missingRenderChunks).toEqual([]);
  });
});

describe("perf.stats and jobs.{list,cancel}", () => {
  test("perf.stats parses JSON and log frame timings and identifies >33ms heavy stretches", async () => {
    const dir = makeInspectFilm();
    const frames = [];
    for (let i = 0; i < 12; i++) frames.push({ t: 0.2 * i, ms: 12, samples: 1 });
    for (let i = 0; i < 12; i++) frames.push({ t: 4.5 + 0.2 * i, ms: 55, samples: 1 });
    writeFileSync(
      join(dir, "renders/perf.json"),
      JSON.stringify({ frames, stages: { encode: 420, mix: 180 } }),
    );
    writeFileSync(join(dir, "renders/render.log"), "stage boot: 125ms\n");

    const registry = await buildFilmRegistry();
    const res = await registry.execute(
      "perf.stats",
      {},
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(res.ok).toBe(true);
    expect(res.result.sampleCount).toBe(24);
    expect(res.result.heavyStretches.length).toBe(1);
    expect(res.result.heavyStretches[0].name).toBe("Shot B");
    expect(res.result.heavyStretches[0].medianMs).toBe(55);
    expect(res.result.stages).toEqual({ encode: 420, mix: 180, boot: 125 });
    expect(res.result.costSummary).toContain("55 ms");
  });

  test("jobs.list discovers disk & Studio jobs and jobs.cancel enforces verified PID + dry-run safety", async () => {
    const dir = makeInspectFilm();
    const registry = await buildFilmRegistry();

    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
      stdio: "ignore",
    });
    cleanup.push(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
    });

    mkdirSync(join(dir, "renders/clip"), { recursive: true });
    const jobFile = join(dir, "renders/clip/job.json");
    writeFileSync(
      jobFile,
      JSON.stringify({
        key: "render-clip",
        jobId: "job-clip-1",
        pid: child.pid,
        status: "running",
        say: "Rendering clip",
      }),
    );

    const selfJobFile = join(dir, "renders/self-job.json");
    mkdirSync(join(dir, ".studio/jobs"), { recursive: true });
    writeFileSync(
      join(dir, ".studio/jobs/self.json"),
      JSON.stringify({ key: "self-proc", jobId: "self-1", pid: process.pid, status: "running" }),
    );
    writeFileSync(
      join(dir, ".studio/jobs/parent.json"),
      JSON.stringify({ key: "parent-proc", jobId: "parent-1", pid: process.ppid, status: "running" }),
    );

    const activity = createActivity(() => {});
    const film = openFilm(dir, { send: () => {}, activity });
    const app = createApi(film, {
      page: { dir, html: () => "" },
      events: new Set(),
      send: () => {},
      activity,
      port: 0,
    });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
    cleanup.push(() => {
      server.stop(true);
      film.stop?.();
    });
    writeFileSync(
      join(dir, "renders/live/studio.json"),
      JSON.stringify({ project: dir, port: server.port }),
    );
    activity.add({ say: "Voice gen", job: { key: "voice-gen", pid: child.pid } });

    const listed = await registry.execute(
      "jobs.list",
      {},
      await createEngineContext({ projectDir: dir, offline: false }),
    );
    expect(listed.ok).toBe(true);
    expect(listed.result.jobs.some((j) => j.key === "render-clip" && j.source === "disk")).toBe(true);
    expect(listed.result.jobs.some((j) => j.key === "voice-gen" && j.source === "studio")).toBe(true);

    const unknown = await registry.execute(
      "jobs.cancel",
      { key: "nonexistent-job" },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.code).toBe("NOT_FOUND");

    const unsafe = await registry.execute(
      "jobs.cancel",
      { key: "self-proc" },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(unsafe.ok).toBe(false);
    expect(unsafe.code).toBe("UNSAFE_PID");

    const unsafeParent = await registry.execute(
      "jobs.cancel",
      { key: "parent-proc" },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(unsafeParent.ok).toBe(false);
    expect(unsafeParent.code).toBe("UNSAFE_PID");

    const dryCancel = await registry.execute(
      "jobs.cancel",
      { key: "render-clip" },
      await createEngineContext({ projectDir: dir, offline: true, dryRun: true }),
    );
    expect(dryCancel.ok).toBe(true);
    expect(dryCancel.result.wouldCancel).toBe(true);
    expect(isProcessAlive(child.pid)).toBe(true);
    expect(JSON.parse(readFileSync(jobFile, "utf8")).status).toBe("running");

    const realCancel = await registry.execute(
      "jobs.cancel",
      { key: "render-clip" },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(realCancel.ok).toBe(true);
    expect(realCancel.result.cancelled).toBe(true);
    expect(JSON.parse(readFileSync(jobFile, "utf8")).status).toBe("cancelled");

    const repeatCancel = await registry.execute(
      "jobs.cancel",
      { key: "render-clip" },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(repeatCancel.ok).toBe(true);
    expect(repeatCancel.result.cancelled).toBe(false);
    expect(repeatCancel.result.alreadyExited).toBe(true);
    expect(existsSync(selfJobFile)).toBe(false);
  }, 20_000);
});
