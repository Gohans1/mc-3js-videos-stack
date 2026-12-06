import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-cam-shots-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-film",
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
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 20, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "cam-0", t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 50, customTag: "opening" },
      { id: "cam-1", t: 6, p: [3, 2, 6], l: [0, 1, 0], fov: 45, customMeta: { keep: 1 } },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "shot-0", t: 0, name: "Intro", stageId: "room-a", customShotProp: true },
      {
        id: "shot-1",
        t: 10,
        name: "Middle",
        stageId: "room-b",
        transition: { fx: "crossfade", len: 0.5 },
        hits: [{ t: 12, amount: 0.8 }],
      },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  return dir;
};

test("cam.cut inserts exact pre-cut hold at t - 0.001 and incoming cut key with tailId while preserving custom fields", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const ctx = await createEngineContext({ projectDir: dir, offline: true });

    const cutRes = await registry.execute(
      "cam.cut",
      {
        t: 3,
        p: [10, 3, 4],
        l: [0, 1, 0],
        fov: 35,
        extra: { directorNote: "snap cut" },
      },
      ctx,
    );
    expect(cutRes.ok).toBe(true);
    expect(cutRes.result.holdT).toBeCloseTo(2.999, 6);
    expect(cutRes.result.t).toBe(3);

    const listRes = await registry.execute("cam.list", {}, await createEngineContext({ projectDir: dir, offline: true }));
    const keys = listRes.result.keys;
    expect(keys[0].id).toBe("cam-0");
    expect(keys[0].customTag).toBe("opening");

    const hold = keys.find((k) => Math.abs(k.t - 2.999) < 1e-6);
    const incoming = keys.find((k) => k.t === 3 && k.cut === true);
    expect(hold).toBeDefined();
    expect(incoming).toBeDefined();
    expect(incoming.tailId).toBe(hold.id);
    expect(incoming.directorNote).toBe("snap cut");
    expect(keys.at(-1).id).toBe("cam-1");
    expect(keys.at(-1).customMeta).toEqual({ keep: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cam.orbit generates parametric circular/elliptical arc around target and cam.at/edit/move/shift/ease/delete work cleanly", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const orbit = await run("cam.orbit", {
      target: [0, 1, 0],
      radius: [4, 2],
      startDeg: 0,
      endDeg: 180,
      height: 2.5,
      steps: 4,
      from: 8,
      to: 12,
      fov: 40,
      ease: "smooth",
      cutFirst: true,
    });
    expect(orbit.ok).toBe(true);
    expect(orbit.result.count).toBe(5);
    expect(orbit.result.keys[0].p).toEqual([4, 2.5, 0]);
    expect(orbit.result.keys[2].p).toEqual([0, 2.5, 2]);
    expect(orbit.result.keys[4].p).toEqual([-4, 2.5, 0]);
    expect(orbit.result.keys[0].cut).toBe(true);
    expect(orbit.result.tailId).toBe(orbit.result.keys[0].tailId);

    const sample = await run("cam.at", { t: 10 });
    expect(sample.ok).toBe(true);
    expect(sample.result.pose.p[2]).toBeCloseTo(2, 2);

    const edit = await run("cam.edit", { id: "cam-0", fov: 62, extra: { customTag: "still-here", extraFlag: 9 } });
    expect(edit.ok).toBe(true);
    expect(edit.result.key.fov).toBe(62);
    expect(edit.result.key.extraFlag).toBe(9);

    const ease = await run("cam.ease", { id: "cam-1", ease: "snapOut", matchSpeed: true });
    expect(ease.ok).toBe(true);
    expect(ease.result.key.ease).toBe("snapOut");

    const move = await run("cam.move", { id: "cam-1", to: 5.5 });
    expect(move.ok).toBe(true);
    expect(move.result.to).toBe(5.5);

    const shift = await run("cam.shift", { delta: 0.5, from: 5, to: 6 });
    expect(shift.ok).toBe(true);
    expect(shift.result.moved).toBe(1);

    const del = await run("cam.delete", { id: orbit.result.ids[4] });
    expect(del.ok).toBe(true);
    expect(del.result.deletedCount).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shots.split carries stageId, shots.edit preserves custom fields, and shots.merge auto-prunes orphan transitions", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const split = await run("shots.split", { at: 5, name: "Split Part" });
    expect(split.ok).toBe(true);
    expect(split.result.shot.stageId).toBe("room-a");
    expect(split.result.shot.t).toBe(5);

    const edit = await run("shots.edit", {
      id: "shot-0",
      camera: { look: "target", lead: 0.5 },
      optics: { focalLength: { a: { t: 0, value: 35 } } },
      shutter: { angle: 180 },
      cameraClock: "output",
      adjust: { basic: { contrast: 10 } },
    });
    expect(edit.ok).toBe(true);
    expect(edit.result.shot.customShotProp).toBe(true);
    expect(edit.result.shot.camera.lead).toBe(0.5);
    expect(edit.result.shot.shutter.angle).toBe(180);

    const hitAdd = await run("shots.hit.add", { id: "shot-0", t: 2, amount: 0.4, fovPulse: -3 });
    expect(hitAdd.ok).toBe(true);

    const trSet = await run("shots.transition.set", { id: split.result.createdId, fx: "wipe", len: 0.4 });
    expect(trSet.ok).toBe(true);

    const merge = await run("shots.merge", { id: "shot-0", intoId: "shot-0" }).catch(() => null);
    expect(merge?.ok).toBeFalsy();

    const mergeClean = await run("shots.merge", { index: 0 });
    expect(mergeClean.ok).toBe(true);
    expect(mergeClean.result.prunedTransitions).toBeGreaterThanOrEqual(1);

    const list = await run("shots.list", {});
    expect(list.result.shots.length).toBe(2);
    expect(list.result.shots[0].transition).toBeUndefined();
    expect(list.result.shots[1].id).toBe("shot-1");

    const hitRem = await run("shots.hit.remove", { id: "shot-0", hitIndex: 0 });
    expect(hitRem.ok).toBe(true);
    expect(hitRem.result.removed).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
