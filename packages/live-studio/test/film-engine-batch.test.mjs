import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry, runFilmCli } from "../film.mjs";
import { UsageError } from "../src/film-engine/args.mjs";
import { createEngineContext, runBatch } from "../src/film-engine/registry.mjs";

const FILM_BIN = join(import.meta.dir, "../film.mjs");

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-batch-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-batch-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
        sfx: "sound/sfx",
      },
    }),
  );
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 16;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 16, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([{ id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 }]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([{ id: "s0", t: 0, name: "Start" }]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(join(dir, "src/timeline/text.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/lights.json"), JSON.stringify({ keys: [{ id: "l0", t: 0, preset: "studio-three-point" }] }));
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ beds: [], sfx: [{ id: "sfx0", name: "missing_sound_effect", at: 2, gain: -6 }] }),
  );
  return dir;
};

test("CommandRegistry validates unknown params with typo suggestions, supports describe with live enabled, and handles panics safely", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    registry.register({
      id: "test.boom",
      namespace: "test",
      summary: "Always throws",
      effect: "read",
      params: { alpha: { type: "number" } },
      enabled: () => ({ ok: false, reason: "missing prerequisite" }),
      run() {
        throw new Error("boom");
      },
    });

    const ctx = await createEngineContext({ projectDir: dir, offline: true });
    const desc = await registry.describe("test.boom", ctx);
    expect(desc.enabled).toEqual({ ok: false, reason: "missing prerequisite" });

    expect(() => registry.get("cam.ctu")).toThrow(UsageError);
    let typoErr = null;
    try {
      await registry.execute("cam.add", { t: 1, p: [0, 0, 0], l: [0, 0, 0], fvo: 45 }, ctx);
    } catch (err) {
      typoErr = err;
    }
    expect(typoErr).toBeInstanceOf(UsageError);
    expect(typoErr?.message).toMatch(/Did you mean "fov"/);

    const disabledExec = await registry.execute("test.boom", { alpha: 1 }, ctx);
    expect(disabledExec.ok).toBe(false);
    expect(disabledExec.code).toBe("DISABLED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inspect.* commands and strict inspect.health offline media exit codes work end-to-end", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const sum = await run("inspect.summary", {});
    expect(sum.ok).toBe(true);
    expect(sum.result.counts.shots).toBe(1);

    const all = await run("inspect.all", {});
    expect(all.ok).toBe(true);
    expect(all.result.docs.cam).toBeDefined();

    const docF = await run("inspect.doc", { doc: "cam", from: 0, to: 1 });
    expect(docF.ok).toBe(true);
    expect(docF.result.filteredCount).toBe(1);

    const clocks = await run("inspect.clocks", { at: 2 });
    expect(clocks.ok).toBe(true);
    expect(clocks.result.at.scene).toBe(2);

    const locks = await run("inspect.locks", {});
    expect(locks.ok).toBe(true);

    const healthStrict = await run("inspect.health", {});
    expect(healthStrict.ok).toBe(false);
    expect(healthStrict.exitCode).toBe(1);
    expect(healthStrict.result.offlineMedia.length).toBe(1);

    const healthAllowed = await run("inspect.health", { allowOffline: true });
    expect(healthAllowed.ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

test("runBatch --atomic chains staged in-memory writes across commands and rolls back completely on failure or --dry-run", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const camBefore = readFileSync(join(dir, "src/timeline/cam.json"), "utf8");
    const shotsBefore = readFileSync(join(dir, "src/timeline/shots.json"), "utf8");

    const scriptOk = [
      "# comment line",
      JSON.stringify({ id: "cam.cut", params: { t: 4, p: [8, 2, 5], l: [0, 1, 0], fov: 35 } }),
      JSON.stringify({ id: "cam.edit", params: { at: 4, reason: "chained-see-cut" } }),
      JSON.stringify({ id: "shots.add", params: { t: 4, name: "Cut Shot" } }),
    ].join("\n");

    const dryCtx = await createEngineContext({ projectDir: dir, offline: true, dryRun: true, wantDiff: true });
    const dryRes = await runBatch(registry, scriptOk, dryCtx, { atomic: true });
    expect(dryRes.ok).toBe(true);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.changed).toEqual(["cam", "shots"]);
    expect(dryRes.diff.cam.changed).toBe(true);
    expect(readFileSync(join(dir, "src/timeline/cam.json"), "utf8")).toBe(camBefore);
    expect(readFileSync(join(dir, "src/timeline/shots.json"), "utf8")).toBe(shotsBefore);

    const scriptFail = [
      JSON.stringify({ id: "cam.add", params: { t: 2, p: [1, 2, 3], l: [0, 0, 0] } }),
      JSON.stringify({ id: "shots.add", params: { t: 0, name: "Duplicate t=0 fails" } }),
    ].join("\n");
    const failCtx = await createEngineContext({ projectDir: dir, offline: true });
    const failRes = await runBatch(registry, scriptFail, failCtx, { atomic: true });
    expect(failRes.ok).toBe(false);
    expect(failRes.rolledBack).toBe(true);
    expect(readFileSync(join(dir, "src/timeline/cam.json"), "utf8")).toBe(camBefore);

    const pollutedBatch = JSON.stringify({ id: "cam.add", params: { __proto__: { polluted: true }, t: 1 } });
    const pollutedCtx = await createEngineContext({ projectDir: dir, offline: true });
    const pollutedRes = await runBatch(registry, pollutedBatch, pollutedCtx, { atomic: false });
    expect(pollutedRes.ok).toBe(false);
    expect(pollutedRes.results[0].code).toBe("USAGE_ERROR");

    const commitCtx = await createEngineContext({ projectDir: dir, offline: true });
    const commitRes = await runBatch(registry, scriptOk, commitCtx, { atomic: true });
    expect(commitRes.ok).toBe(true);
    expect(commitRes.changed).toEqual(["cam", "shots"]);

    const camAfter = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
    const cutKey = camAfter.find((k) => k.t === 4 && k.cut === true);
    expect(cutKey).toBeDefined();
    expect(cutKey.reason).toBe("chained-see-cut");
    const shotsAfter = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shotsAfter.length).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI shortcuts, events/recover, and subprocess exit codes work end-to-end", async () => {
  const dir = makeTempFilm();
  try {
    const code1 = await runFilmCli(["--film", dir, "--offline", "cam", "add", "t=3", "p=[1,2,3]", "l=[0,1,0]", "fov=40"]);
    expect(code1).toBe(0);

    const healthFail = spawnSync(
      process.execPath,
      [FILM_BIN, "--film", dir, "--offline", "inspect", "health"],
      { encoding: "utf8" },
    );
    expect(healthFail.status).toBe(1);

    const healthOk = spawnSync(
      process.execPath,
      [FILM_BIN, "--film", dir, "--offline", "inspect", "health", "--allow-offline"],
      { encoding: "utf8" },
    );
    expect(healthOk.status).toBe(0);

    const cmds = spawnSync(process.execPath, [FILM_BIN, "commands", "cam", "--json"], {
      encoding: "utf8",
    });
    expect(cmds.status).toBe(0);
    const parsedCmds = JSON.parse(cmds.stdout);
    expect(parsedCmds.commands.some((c) => c.id === "cam.cut")).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);

test("events, recover.snapshot/undo/prune/restore, diff.doc, --dry-run safety, and standalone scopes outside film dir", async () => {
  const dir = makeTempFilm();
  const nonFilmDir = mkdtempSync(join(tmpdir(), "non-film-scopes-"));
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const dryAdd = await run("cam.add", { t: 2, p: [1, 2, 3], l: [0, 0, 0] }, { dryRun: true });
    expect(dryAdd.ok).toBe(true);
    expect((await run("recover.list", {})).result.snapshots.length).toBe(0);

    const realAdd = await run("cam.add", { t: 2, p: [1, 2, 3], l: [0, 0, 0] });
    expect(realAdd.ok).toBe(true);

    const snapsAfterWrite = (await run("recover.list", {})).result.snapshots;
    expect(snapsAfterWrite.length).toBe(1);
    const snapId = snapsAfterWrite[0].id;

    const diffRes = await run("diff.doc", { doc: "cam", base: snapId });
    expect(diffRes.ok).toBe(true);
    expect(diffRes.result.diffs.cam.changed).toBe(true);

    const badDiff = await run("diff.doc", { doc: "cam", base: "does-not-exist" });
    expect(badDiff.ok).toBe(false);
    expect(badDiff.code).toBe("NOT_FOUND");

    const evList = await run("events.list", {});
    expect(evList.ok).toBe(true);
    expect(Array.isArray(evList.result.events)).toBe(true);
    expect(evList.result.events.length).toBeGreaterThanOrEqual(1);

    const dryClear = await run("events.clear", {}, { dryRun: true });
    expect(dryClear.ok).toBe(true);
    expect((await run("events.list", {})).result.events.length).toBeGreaterThanOrEqual(1);

    const dryPrune = await run("recover.prune", { keep: 0 }, { dryRun: true });
    expect(dryPrune.ok).toBe(true);
    expect((await run("recover.list", {})).result.snapshots.length).toBe(1);

    const dryUndo = await run("recover.undo", {}, { dryRun: true });
    expect(dryUndo.ok).toBe(true);
    expect((await run("cam.list", {})).result.keys.length).toBe(2);

    const undone = await run("recover.undo", {});
    expect(undone.ok).toBe(true);
    expect((await run("cam.list", {})).result.keys.length).toBe(1);

    const manualSnap = await run("recover.snapshot", { reason: "manual-checkpoint" });
    expect(manualSnap.ok).toBe(true);
    expect(manualSnap.result.id).toBeDefined();

    const dryRestore = await run("recover.restore", { id: manualSnap.result.id }, { dryRun: true });
    expect(dryRestore.ok).toBe(true);

    const clearRes = await run("events.clear", {});
    expect(clearRes.ok).toBe(true);
    expect((await run("events.list", {})).result.events.length).toBe(0);

    const missingPng = join(nonFilmDir, "missing.png");
    const scopesAttempt = spawnSync(
      process.execPath,
      [FILM_BIN, "scopes", missingPng, "--json"],
      { cwd: nonFilmDir, encoding: "utf8" },
    );
    expect(scopesAttempt.status).toBe(1);
    expect(scopesAttempt.stderr + scopesAttempt.stdout).not.toContain("not a film directory");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(nonFilmDir, { recursive: true, force: true });
  }
}, 20_000);
