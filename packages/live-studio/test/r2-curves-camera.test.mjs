import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { registerCamShotsCommands } from "../src/film-engine/cam-shots.mjs";
import {
  catmullTangents3d,
  filletPath3d,
  parseFfmpegScdetOutput,
  parseScenesJson,
  registerR2CurvesCameraCommands,
} from "../src/film-engine/r2-curves-camera.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";

const tmpRoot = mkdtempSync(join(tmpdir(), "r2-curves-cam-"));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpRoot, "film-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "r2-curves-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        lightsTimeline: "src/timeline/lights.json",
        markersTimeline: "src/timeline/markers.json",
        timingTimeline: "src/timeline/timing.json",
        keyFiles: {
          "src/timeline/props.json": "props",
        },
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 12, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0, p: [0, 2, 0], l: [0, 1, 0], locked: true, customKeep: "c0-tag" },
      { id: "c1", t: 2, p: [4, 2, 0], l: [0, 1, 0] },
      { id: "c2", t: 4, p: [4, 2, 4], l: [0, 1, 0] },
      { id: "c3", t: 6, p: [0, 2, 4], l: [0, 1, 0], cut: true },
      { id: "c4", t: 8, p: [0, 3, 8], l: [0, 1, 0], locked: true },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({
      target: [0, 1, 0],
      keys: [
        { id: "l0", t: 1, key: { intensity: 1.5 } },
        { id: "l1", t: 3, key: { intensity: 2.2 } },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/props.json"),
    JSON.stringify({
      steve: [
        { t: 1.5, mood: "calm" },
        { t: 3.5, mood: "happy" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      {
        id: "shot-0",
        t: 0,
        name: "Rail Shot",
        stageId: "main",
        camera: {
          look: "target",
          rail: [
            [0, 2, 0],
            [4, 2, 0],
            [4, 2, 4],
          ],
        },
      },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/markers.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ speeds: [], freezes: [], velocity: [] }),
  );
  return dir;
};

const buildRegistry = () => {
  const reg = new CommandRegistry();
  registerCamShotsCommands(reg);
  registerR2CurvesCameraCommands(reg);
  return reg;
};

test("cam.ease supports bulk ids/from+to, all 5 curve modes, and scalar in/out influences", async () => {
  const dir = makeTempFilm();
  const reg = buildRegistry();
  const run = async (id, params, opts = {}) =>
    reg.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

  const bulkIds = await run("cam.ease", {
    ids: ["c1", "c2"],
    mode: "continuousBezier",
    inInfluence: 0.4,
    outInfluence: 0.25,
  });
  expect(bulkIds.ok).toBe(true);
  expect(bulkIds.result.updatedCount).toBe(2);
  expect(bulkIds.result.keys[0].ease).toEqual([0.25, 0, 0.6, 1]);
  expect(bulkIds.result.keys[0].motion).toBe("smooth");
  expect(bulkIds.result.keys[0].matchSpeed).toBe(true);

  const rangeHold = await run("cam.ease", { from: 4, to: 6, mode: "hold" });
  expect(rangeHold.ok).toBe(true);
  expect(rangeHold.result.updatedCount).toBe(2);
  expect(rangeHold.result.keys[0].motion).toBe("hold");

  const linear = await run("cam.ease", { id: "c2", mode: "linear" });
  expect(linear.ok).toBe(true);
  expect(linear.result.key.ease).toBe("linear");
  expect(linear.result.key.motion).toBe("linear");

  const cubic = await run("cam.ease", { id: "c1", mode: "cubic", inInfluence: 0.5, outInfluence: 0.5 });
  expect(cubic.ok).toBe(true);
  expect(cubic.result.key.ease).toEqual([0.5, 0, 0.5, 1]);
});

test("keys.moveMany performs collision-safe atomic multi-doc moves and clamps at 0 & locked neighbors", async () => {
  const dir = makeTempFilm();
  const reg = buildRegistry();
  const run = async (id, params, opts = {}) =>
    reg.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

  const swapMove = await run("keys.moveMany", {
    targets: [
      { doc: "cam", id: "c1" },
      { doc: "cam", id: "c2" },
      { doc: "lights", id: "l0" },
      { doc: "props", path: "steve", index: 0 },
    ],
    delta: 2,
  });
  expect(swapMove.ok).toBe(true);
  expect(swapMove.result.appliedDelta).toBe(2);
  expect(swapMove.result.movedCount).toBe(4);
  const camAfterSwap = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
  expect(camAfterSwap.find((k) => k.id === "c1").t).toBe(4);
  expect(camAfterSwap.find((k) => k.id === "c2").t).toBe(6);

  const clampLeft = await run("keys.moveMany", {
    targets: [
      { doc: "cam", id: "c1" },
      { doc: "lights", id: "l0" },
    ],
    delta: -10,
    clamp: true,
  });
  expect(clampLeft.ok).toBe(true);
  expect(clampLeft.result.clamped).toBe(true);
  expect(clampLeft.result.appliedDelta).toBe(-3);
  const camAfterLeft = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
  const lightsAfterLeft = JSON.parse(readFileSync(join(dir, "src/timeline/lights.json"), "utf8"));
  expect(lightsAfterLeft.keys.find((k) => k.id === "l0").t).toBe(0);
  expect(camAfterLeft.find((k) => k.id === "c1").t).toBe(1);

  const clampRight = await run("keys.moveMany", {
    targets: [{ doc: "cam", id: "c2" }],
    delta: 20,
    clamp: true,
  });
  expect(clampRight.ok).toBe(true);
  expect(clampRight.result.clamped).toBe(true);
  const camAfterRight = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
  const c2T = camAfterRight.find((k) => k.id === "c2").t;
  expect(c2T).toBeLessThan(8);
  expect(c2T).toBeCloseTo(7.999, 3);

  const lockedFail = await run("keys.moveMany", {
    targets: [
      { doc: "cam", id: "c0" },
      { doc: "lights", id: "l1" },
    ],
    delta: 0.5,
  });
  expect(lockedFail.ok).toBe(false);
  const lightsUnchanged = JSON.parse(readFileSync(join(dir, "src/timeline/lights.json"), "utf8"));
  expect(lightsUnchanged.keys.find((k) => k.id === "l1").t).toBe(3);

  let nonTimedErr = null;
  try {
    await run("keys.moveMany", {
      targets: [{ doc: "text", path: "items", index: 0 }],
      delta: 1,
    });
  } catch (e) {
    nonTimedErr = e;
  }
  expect(String(nonTimedErr?.message ?? "")).toMatch(/not a timed keyframe lane/);

  const interpRes = await run("keys.interp", {
    doc: "lights",
    ids: ["l0", "l1"],
    mode: "autoBezier",
    inInfluence: 0.3,
    outInfluence: 0.3,
  });
  expect(interpRes.ok).toBe(true);
  expect(interpRes.result.updatedCount).toBe(2);
  expect(interpRes.result.keys[0].ease).toEqual([0.3, 0, 0.7, 1]);

  const faceInterp = await run("keys.interp", {
    doc: "props",
    path: "steve",
    indices: [0, 1],
    mode: "hold",
  });
  expect(faceInterp.ok).toBe(true);
  expect(faceInterp.result.keys[0].motion).toBe("hold");
});

test("cam.path.smooth computes C1 circular fillets on shot rails and Catmull handles on cam.json without crossing cuts", async () => {
  const fillet = filletPath3d(
    [
      [0, 0, 0],
      [4, 0, 0],
      [4, 0, 4],
    ],
    { radius: 1, segments: 4 },
  );
  expect(fillet.fillets.length).toBe(1);
  expect(fillet.fillets[0].turnDeg).toBeCloseTo(90, 2);
  expect(fillet.fillets[0].entry).toEqual([3, 0, 0]);
  expect(fillet.fillets[0].exit).toEqual([4, 0, 1]);
  expect(fillet.fillets[0].radiusUsed).toBeCloseTo(1, 3);
  expect(fillet.points.length).toBe(7);

  const tangents = catmullTangents3d([
    [0, 0, 0],
    [3, 0, 0],
    [6, 6, 0],
  ]);
  expect(tangents[1].outHandle).toEqual([1, 1, 0]);
  expect(tangents[1].inHandle).toEqual([-1, -1, 0]);

  const dir = makeTempFilm();
  const reg = buildRegistry();
  const run = async (id, params, opts = {}) =>
    reg.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

  const railRes = await run("cam.path.smooth", { shotId: "shot-0", radius: 1, segments: 4 });
  expect(railRes.ok).toBe(true);
  expect(railRes.result.method).toBe("fillet");
  expect(railRes.result.fillets.length).toBe(1);
  expect(railRes.result.afterCount).toBe(7);
  const shots = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
  expect(shots[0].camera.rail.length).toBe(7);

  const camSmooth = await run("cam.path.smooth", { from: 0, to: 10 });
  expect(camSmooth.ok).toBe(true);
  expect(camSmooth.result.updatedCount).toBe(5);
  const cam = JSON.parse(readFileSync(join(dir, "src/timeline/cam.json"), "utf8"));
  expect(cam[0].customKeep).toBe("c0-tag");
  expect(cam[1].outHandle).toBeDefined();
  expect(cam[1].inHandle).toBeDefined();
  expect(cam[3].outHandle[0]).toBeCloseTo(0, 3);
  expect(cam[3].outHandle[2]).toBeGreaterThan(0.5);
});

test(
  "shots.detectCuts parses scenesJson and ffmpeg scdet cuts, applying to markers/shots with dry-run safety",
  async () => {
    const parsedScdet = parseFfmpegScdetOutput(
      "[scdet @ 000] lavfi.scd.score: 42.5, lavfi.scd.time: 1.000\n" +
        "[scdet @ 000] lavfi.scd.score: 38.0, lavfi.scd.time: 1.100\n" +
        "[scdet @ 000] lavfi.scd.score: 51.2, lavfi.scd.time: 2.500\n",
      0.4,
    );
    expect(parsedScdet.map((c) => c.t)).toEqual([1, 2.5]);

    const parsedJson = parseScenesJson(
      {
        schemaVersion: 1,
        cutsSeconds: [1.2, 1.35, 3.8],
        scenes: [
          { scene: 1, startSeconds: 0, endSeconds: 1.2 },
          { scene: 2, startSeconds: 1.2, endSeconds: 3.8 },
        ],
      },
      0.5,
    );
    expect(parsedJson.map((c) => c.t)).toEqual([1.2, 3.8]);

    const dir = makeTempFilm();
    const reg = buildRegistry();
    const run = async (id, params, opts = {}) =>
      reg.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const scenesPath = join(dir, "scenes-result.json");
    writeFileSync(
      scenesPath,
      JSON.stringify({
        schemaVersion: 1,
        status: "completed",
        cutsSeconds: [2.5, 6.0],
        scenes: [
          { scene: 1, startSeconds: 0, endSeconds: 2.5 },
          { scene: 2, startSeconds: 2.5, endSeconds: 6.0 },
          { scene: 3, startSeconds: 6.0, endSeconds: 10.0 },
        ],
      }),
    );

    const dryMarkers = await run(
      "shots.detectCuts",
      { scenesJson: "scenes-result.json", apply: "markers" },
      { dryRun: true },
    );
    expect(dryMarkers.ok).toBe(true);
    expect(dryMarkers.result.cutsSeconds).toEqual([2.5, 6]);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/markers.json"), "utf8")).items.length).toBe(0);

    const applyMarkers = await run("shots.detectCuts", {
      scenesJson: "scenes-result.json",
      apply: "markers",
    });
    expect(applyMarkers.ok).toBe(true);
    expect(applyMarkers.result.appliedCount).toBe(2);
    expect(JSON.parse(readFileSync(join(dir, "src/timeline/markers.json"), "utf8")).items.length).toBe(2);

    const applyShots = await run("shots.detectCuts", {
      scenesJson: "scenes-result.json",
      apply: "shots",
    });
    expect(applyShots.ok).toBe(true);
    expect(applyShots.result.appliedCount).toBe(2);
    const shots = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shots.map((s) => s.t)).toEqual([0, 2.5, 6]);

    const vid = join(dir, "cuts.mp4");
    const r = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0xff1010:s=64x64:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x10ff10:s=64x64:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x1010ff:s=64x64:r=10:d=1",
        "-filter_complex",
        "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
        "-map",
        "[v]",
        "-pix_fmt",
        "yuv420p",
        vid,
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(r.status).toBe(0);

    const ffRes = await run("shots.detectCuts", {
      video: "cuts.mp4",
      threshold: 10,
      minSceneSec: 0.4,
      apply: "none",
    });
    expect(ffRes.ok).toBe(true);
    expect(ffRes.result.count).toBe(2);
    expect(Math.abs(ffRes.result.cutsSeconds[0] - 1.0)).toBeLessThan(0.2);
    expect(Math.abs(ffRes.result.cutsSeconds[1] - 2.0)).toBeLessThan(0.2);
  },
  30_000,
);
