import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import {
  assertRangePair,
  assertSafeJsonValue,
  coerceValue,
  EXIT_USAGE,
  parseArgv,
  UsageError,
} from "../src/film-engine/args.mjs";
import { createEngineContext, runBatch } from "../src/film-engine/registry.mjs";
import {
  atomicWriteNewSync,
  atomicWriteUniqueSync,
  computeProjectRevision,
  createRecoverySnapshot,
  uniqueCollisionPathSync,
} from "../src/safe-fs.mjs";
import { openTimelineClient } from "../src/timeline-client.mjs";

const dirs = [];
const makeTempDir = (prefix = "r2-safety-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const makeFilm = () => {
  const dir = makeTempDir("r2-cas-film-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "r2-cas-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 20, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([{ id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 }]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "s0", t: 0, name: "A" },
      { id: "s1", t: 4, name: "B" },
      { id: "s2", t: 10, name: "C" },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      preset: "zack-d-films",
      items: [
        { id: "t0", kind: "text", track: 0, from: 0, to: 4, text: "Alpha" },
        { id: "t1", kind: "text", track: 0, from: 4, to: 8, text: "Beta" },
        { id: "t2", kind: "text", track: 0, from: 8, to: 12, text: "Gamma" },
      ],
    }),
  );
  writeFileSync(join(dir, "src/timeline/lights.json"), JSON.stringify({ keys: [{ id: "l0", t: 0, preset: "studio-three-point" }] }));
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

describe("safe-fs exclusive writes, DST collision naming, and canonical project revision", () => {
  test("atomicWriteNewSync rejects existing target with EEXIST without modifying original", () => {
    const dir = makeTempDir();
    const target = join(dir, "out/snapshot.json");
    const first = atomicWriteNewSync(target, '{"v":1}\n');
    expect(first.bytes).toBe(8);
    expect(readFileSync(target, "utf8")).toBe('{"v":1}\n');

    let err = null;
    try {
      atomicWriteNewSync(target, '{"v":2}\n');
    } catch (e) {
      err = e;
    }
    expect(err?.code).toBe("EEXIST");
    expect(readFileSync(target, "utf8")).toBe('{"v":1}\n');
  });

  test("uniqueCollisionPathSync, atomicWriteUniqueSync, and createRecoverySnapshot generate DST-safe -collision-N suffixes", () => {
    const dir = makeTempDir();
    const base = join(dir, "20261101T013000Z.json");
    const w0 = atomicWriteUniqueSync(base, '{"n":0}\n');
    const w1 = atomicWriteUniqueSync(base, '{"n":1}\n');
    const w2 = atomicWriteUniqueSync(base, '{"n":2}\n');

    expect(w0.collision).toBe(false);
    expect(w1.collision).toBe(true);
    expect(w1.path.endsWith("20261101T013000Z-collision-1.json")).toBe(true);
    expect(w2.path.endsWith("20261101T013000Z-collision-2.json")).toBe(true);
    expect(uniqueCollisionPathSync(base).endsWith("-collision-3.json")).toBe(true);

    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    writeFileSync(join(dir, "src/timeline/cam.json"), "[]\n");
    const s1 = createRecoverySnapshot(dir, "dst-a", ["src/timeline/cam.json"], { id: "same-stamp" });
    const s2 = createRecoverySnapshot(dir, "dst-b", ["src/timeline/cam.json"], { id: "same-stamp" });
    expect(s1.id).toBe("same-stamp");
    expect(s2.id).toBe("same-stamp-collision-1");
    expect(existsSync(s1.path)).toBe(true);
    expect(existsSync(s2.path)).toBe(true);
  });

  test("computeProjectRevision is deterministic regardless of input path order and detects file edits", () => {
    const dir = makeFilm();
    const rA = computeProjectRevision(dir, ["src/timeline/shots.json", "src/timeline/cam.json"]);
    const rB = computeProjectRevision(dir, ["src/timeline/cam.json", "src/timeline/shots.json"]);
    expect(rA.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(rA.revision).toBe(rB.revision);

    writeFileSync(
      join(dir, "src/timeline/cam.json"),
      JSON.stringify([{ id: "c0", t: 0, p: [1, 2, 5], l: [0, 1, 0], fov: 50 }]),
    );
    const rC = computeProjectRevision(dir, ["src/timeline/cam.json", "src/timeline/shots.json"]);
    expect(rC.revision).not.toBe(rA.revision);
  });
});

describe("CAS expectedRevision guard & no-op dirty-write suppression", () => {
  test("timeline-client returns revision on reads/writes and rejects stale expectedRevision with REVISION_CONFLICT", async () => {
    const dir = makeFilm();
    const client = openTimelineClient(dir, { offline: true });
    const rev0 = client.revision().revision;
    const cam = await client.read("cam");
    expect(cam.revision).toBe(rev0);

    const saved = await client.write(
      "cam",
      cam.version,
      [{ ...cam.data[0], fov: 60 }],
      { expectedRevision: rev0 },
    );
    expect(saved.ok).toBe(true);
    expect(saved.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.revision).not.toBe(rev0);

    const cam2 = await client.read("cam");
    let conflict = null;
    try {
      await client.write("cam", cam2.version, [{ ...cam2.data[0], fov: 70 }], {
        expectedRevision: rev0,
      });
    } catch (e) {
      conflict = e;
    }
    expect(conflict?.code).toBe("REVISION_CONFLICT");
    expect(conflict?.expected).toBe(rev0);
    expect(conflict?.current).toBe(saved.revision);

    let manyConflict = null;
    try {
      await client.writeMany(
        [{ doc: "cam", base: cam2.version, data: [{ ...cam2.data[0], fov: 75 }] }],
        { expectedRevision: rev0 },
      );
    } catch (e) {
      manyConflict = e;
    }
    expect(manyConflict?.code).toBe("REVISION_CONFLICT");
    expect(manyConflict?.current).toBe(saved.revision);
  });

  test("createStagedClient.commit skips recovery snapshot & disk write on no-op writes and enforces expectedRevision in registry/batch", async () => {
    const dir = makeFilm();
    const registry = await buildFilmRegistry();
    const camPath = join(dir, "src/timeline/cam.json");
    const mtimeBefore = statSync(camPath).mtimeMs;

    const ctx1 = await createEngineContext({ projectDir: dir, offline: true });
    const rev0 = ctx1.client.revision().revision;
    const noOp = await registry.execute("cam.edit", { id: "c0", fov: 50 }, ctx1);
    expect(noOp.ok).toBe(true);
    expect(noOp.skippedNoOp).toBe(true);
    expect(noOp.changed).toEqual([]);
    expect(statSync(camPath).mtimeMs).toBe(mtimeBefore);
    expect(existsSync(join(dir, ".studio/recovery"))).toBe(false);

    const ctxStale = await createEngineContext({
      projectDir: dir,
      offline: true,
      expectedRevision: "0".repeat(64),
    });
    const staleRes = await registry.execute("cam.edit", { id: "c0", fov: 62 }, ctxStale);
    expect(staleRes.ok).toBe(false);
    expect(staleRes.code).toBe("REVISION_CONFLICT");
    expect(staleRes.details).toEqual({ expected: "0".repeat(64), current: rev0 });

    const batchStaleCtx = await createEngineContext({
      projectDir: dir,
      offline: true,
      expectedRevision: "f".repeat(64),
    });
    const batchRes = await runBatch(
      registry,
      JSON.stringify({ id: "cam.edit", params: { id: "c0", fov: 65 } }),
      batchStaleCtx,
      { atomic: true },
    );
    expect(batchRes.ok).toBe(false);
    expect(batchRes.code).toBe("REVISION_CONFLICT");
    expect(batchRes.rolledBack).toBe(true);
    expect(JSON.parse(readFileSync(camPath, "utf8"))[0].fov).toBe(50);

    mkdirSync(join(dir, "sound/sfx"), { recursive: true });
    const orphanPath = join(dir, "sound/sfx/orphan.wav");
    writeFileSync(orphanPath, "RIFF");
    const staleSidecarCtx = await createEngineContext({
      projectDir: dir,
      offline: true,
      expectedRevision: "0".repeat(64),
    });
    const staleSidecar = await registry.execute("edit.removeUnused", { apply: true }, staleSidecarCtx);
    expect(staleSidecar.ok).toBe(false);
    expect(staleSidecar.code).toBe("REVISION_CONFLICT");
    expect(existsSync(orphanPath)).toBe(true);
  });
});

describe("args.mjs guardrails (NaN/Infinity, range pairs, --expected-revision, --no-wait) & timing-algebra overwritten", () => {
  test("rejects NaN/Infinity recursively, rejects lone from/to with exitCode 2, and parses --expected-revision & --no-wait", () => {
    expect(() => assertSafeJsonValue({ a: [1, Number.NaN] })).toThrow(UsageError);
    expect(() => assertSafeJsonValue({ nested: { x: Number.POSITIVE_INFINITY } })).toThrow(UsageError);
    expect(() => assertSafeJsonValue(Number.NEGATIVE_INFINITY)).toThrow(UsageError);
    expect(() => coerceValue("1e999")).toThrow(UsageError);

    let loneFromErr = null;
    try {
      assertRangePair({ from: 2 });
    } catch (e) {
      loneFromErr = e;
    }
    expect(loneFromErr).toBeInstanceOf(UsageError);
    expect(loneFromErr?.exitCode).toBe(EXIT_USAGE);

    expect(() => assertRangePair({ to: 5 })).toThrow(UsageError);
    expect(assertRangePair({ from: 1, to: 5 })).toBe(true);
    expect(assertRangePair({})).toBe(false);

    const parsed = parseArgv([
      "exec",
      "cam.edit",
      "--expected-revision",
      "abc123",
      "--no-wait",
      "fov=45",
    ]);
    expect(parsed.flags.expectedRevision).toBe("abc123");
    expect(parsed.flags.noWait).toBe(true);
    expect(() => parseArgv(["--expected-revision"])).toThrow(UsageError);
  });

  test("edit.slide and edit.roll return overwritten collision reports", async () => {
    const dir = makeFilm();
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const slideText = await run("edit.slide", { lane: "text", id: "t1", delta: 1 });
    expect(slideText.ok).toBe(true);
    expect(slideText.result.overwritten).toEqual([
      {
        doc: "text",
        id: "t2",
        was: { from: 8, to: 12 },
        now: { from: 9, to: 12 },
        pieces: [{ id: "t2", from: 9, to: 12 }],
      },
    ]);

    const rollShots = await run("edit.roll", { lane: "shots", index: 1, delta: -1 });
    expect(rollShots.ok).toBe(true);
    expect(rollShots.result.overwritten).toEqual([
      {
        doc: "shots",
        id: "s0",
        was: { from: 0, to: 4 },
        now: { from: 0, to: 3 },
        pieces: [{ id: "s0", from: 0, to: 3 }],
      },
    ]);
  });
});
