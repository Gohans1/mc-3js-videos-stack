import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFilmRegistry } from "../film.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-timing-edit-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-timing-film",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
        keyFiles: {
          "src/timeline/steve.json": "steve",
        },
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 30;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 30, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 },
      { id: "c1", t: 5, p: [2, 2, 5], l: [0, 1, 0], fov: 45 },
      { id: "c2", t: 12, p: [4, 2, 5], l: [0, 1, 0], fov: 40 },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "s0", t: 0, name: "A", stageId: "stage-1", hits: [{ t: 2, amount: 0.4 }, { t: 6, amount: 0.9 }] },
      { id: "s1", t: 8, name: "B", stageId: "stage-2" },
      { id: "s2", t: 18, name: "C", stageId: "stage-3" },
    ]),
  );
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      items: [
        { id: "t0", kind: "text", preset: null, from: 1, to: 4, text: "First caption", size: 64, color: "#ffffff" },
        { id: "t1", kind: "text", preset: null, from: 7, to: 11, text: "Second caption", size: 48, color: "#000000" },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [
        { id: "b0", name: "music_bed", from: 0, to: 10, start: 2, gain: -12, fadeIn: 0.2, fadeOut: 0.2 },
        { id: "b1", name: "music_bed_2", from: 10, to: 20, start: 0, gain: -10, fadeIn: 0, fadeOut: 0.5 },
      ],
      sfx: [{ id: "sfx0", name: "whoosh", at: 8, gain: -6 }],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ id: "l0", t: 0, preset: "studio-three-point" }, { id: "l1", t: 10, preset: "noir-night" }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({ items: [{ id: "a0", name: "Grade A", from: 2, to: 12, track: 0, grade: { look: "teal-amber" } }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/markers.json"),
    JSON.stringify({ items: [{ id: "m0", t: 10, name: "Beat", kind: "comment" }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/steve.json"),
    JSON.stringify({ moves: [{ t: 0, at: [0, 0, 0] }, { t: 9, at: [2, 0, 0] }] }),
  );
  return dir;
};

test("timing.* commands manage speeds, freezes, cuts, gaps, velocity, clock.map, and layer.set", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const spAdd = await run("timing.speed.add", { from: 0, to: 10, rate: 2 });
    expect(spAdd.ok).toBe(true);
    expect(spAdd.result.speeds).toEqual([{ from: 0, to: 10, rate: 2 }]);

    const spEdit = await run("timing.speed.edit", { index: 0, rate: 4 });
    expect(spEdit.ok).toBe(true);
    expect(spEdit.result.speeds[0].rate).toBe(4);

    const frAdd = await run("timing.freeze.add", { at: 12, duration: 2 });
    expect(frAdd.ok).toBe(true);

    const cutAdd = await run("timing.cut.add", { from: 20, to: 22 });
    expect(cutAdd.ok).toBe(true);

    const gapAdd = await run("timing.gap.add", { from: 24, to: 25 });
    expect(gapAdd.ok).toBe(true);

    const velAdd = await run("timing.velocity.add", {
      from: 0,
      to: 10,
      music: "music_bed",
      beats: [1, 2, 3, 4],
      effect: "flash",
      frequency: 1,
      speed: "fast",
      intensity: 75,
    });
    expect(velAdd.ok).toBe(true);

    const mapped = await run("timing.clock.map", { t: 8, fromClock: "scene" });
    expect(mapped.ok).toBe(true);
    expect(mapped.result.heard).toBeCloseTo(2, 4);

    const layerSet = await run("timing.layer.set", { kind: "text" });
    expect(layerSet.ok).toBe(true);
    expect(layerSet.result.layerKinds.text).toBeDefined();

    const inspected = await run("timing.inspect", {});
    expect(inspected.ok).toBe(true);
    expect(inspected.result.timing.speeds.length).toBe(1);

    expect((await run("timing.freeze.remove", { index: 0, ripple: true })).ok).toBe(true);
    expect((await run("timing.cut.remove", { index: 0 })).ok).toBe(true);
    expect((await run("timing.gap.remove", { index: 0 })).ok).toBe(true);
    expect((await run("timing.velocity.remove", { index: 0 })).ok).toBe(true);
    expect((await run("timing.speed.remove", { index: 0 })).ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("edit.rippleShift, edit.closeGap, edit.lift, edit.extract, and edit.razor respect lanes including keys/*", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const ripple = await run("edit.rippleShift", {
      at: 6,
      delta: 2,
      lanes: ["cam", "text", "markers", "keys/*"],
    });
    expect(ripple.ok).toBe(true);
    expect(ripple.changed).toEqual(["cam", "text", "markers", "keys/0"]);

    const steve = JSON.parse(readFileSync(join(dir, "src/timeline/steve.json"), "utf8"));
    expect(steve.moves[1].t).toBe(11);

    const closeGap = await run("edit.closeGap", { at: 5, lanes: ["text"] });
    expect(closeGap.ok).toBe(true);
    expect(closeGap.result.closed.duration).toBeGreaterThan(0);

    const razor = await run("edit.razor", { at: 5, lanes: ["shots", "sound"] });
    expect(razor.ok).toBe(true);
    expect(razor.result.splitCount).toBe(2);
    const shotsAfterRazor = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shotsAfterRazor[0].hits).toEqual([{ t: 2, amount: 0.4 }]);
    expect(shotsAfterRazor[1].hits).toEqual([{ t: 6, amount: 0.9 }]);
    const soundAfterRazor = JSON.parse(readFileSync(join(dir, "src/timeline/audio.json"), "utf8"));
    expect(soundAfterRazor.beds.length).toBe(3);
    expect(soundAfterRazor.beds[1].start).toBe(7);

    const noRippleKeys = await run("edit.rippleShift", { at: 50, delta: 2, lanes: ["keys/*"] });
    expect(noRippleKeys.ok).toBe(true);
    expect(noRippleKeys.changed).toEqual([]);

    const liftKeys = await run("edit.lift", { from: 9, to: 13, lanes: ["keys/*"] });
    expect(liftKeys.ok).toBe(true);
    expect(liftKeys.changed).toEqual(["keys/0"]);
    const steveAfterLift = JSON.parse(readFileSync(join(dir, "src/timeline/steve.json"), "utf8"));
    expect(steveAfterLift.moves.length).toBe(1);

    const lift = await run("edit.lift", { from: 2, to: 4, lanes: ["sound"], linked: false });
    expect(lift.ok).toBe(true);
    expect(lift.changed).toEqual(["sound"]);

    const extract = await run("edit.extract", { from: 1, to: 2, lanes: ["cam", "markers"] });
    expect(extract.ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("edit.slipPreview is a non-mutating dry-run oracle and slip, slide, roll, duplicate (fresh UUIDs), and pasteAttributes work cleanly", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const beforeAudio = readFileSync(join(dir, "src/timeline/audio.json"), "utf8");
    const preview = await run("edit.slipPreview", {
      lane: "sound",
      id: "b0",
      delta: -5,
      sourceDuration: 20,
    });
    expect(preview.ok).toBe(true);
    expect(preview.result.in).toBe(0);
    expect(preview.result.out).toBe(10);
    expect(preview.result.atLimit).toBe(true);
    expect(preview.result.previous).toBeDefined();
    expect(preview.result.next).toBeDefined();
    expect(readFileSync(join(dir, "src/timeline/audio.json"), "utf8")).toBe(beforeAudio);

    const slip = await run("edit.slip", { lane: "sound", id: "b0", delta: 1.5, sourceDuration: 20 });
    expect(slip.ok).toBe(true);
    expect(slip.result.in).toBe(3.5);
    expect(slip.result.out).toBe(13.5);

    const roll = await run("edit.roll", { lane: "shots", index: 1, delta: 1.5 });
    expect(roll.ok).toBe(true);
    expect(roll.result.t).toBe(9.5);

    const slide = await run("edit.slide", { lane: "sound", id: "b0", delta: 1 });
    expect(slide.ok).toBe(true);

    const dupCam = await run("edit.duplicate", { lane: "cam", id: "c0", to: 15 });
    expect(dupCam.ok).toBe(true);
    expect(dupCam.result.createdIds.length).toBe(1);
    expect(dupCam.result.createdIds[0]).not.toBe("c0");

    const paste = await run("edit.pasteAttributes", {
      lane: "text",
      fromIndex: 0,
      toIndices: [1],
    });
    expect(paste.ok).toBe(true);
    const textDoc = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
    expect(textDoc.items[1].size).toBe(64);
    expect(textDoc.items[1].color).toBe("#ffffff");
    expect(textDoc.items[1].text).toBe("Second caption");

    writeFileSync(
      join(dir, "src/timeline/text.json"),
      JSON.stringify({
        items: [
          { id: "u1", kind: "text", preset: "zack-d-films", track: 0, from: 5, to: 8, text: "Later" },
          { id: "u0", kind: "text", preset: "zack-d-films", track: 0, from: 1, to: 3, text: "Early" },
          { id: "u2", kind: "text", preset: "zack-d-films", track: 1, from: 2, to: 6, text: "Other track" },
        ],
      }),
    );
    const unsortedSlide = await run("edit.slide", { lane: "text", id: "u0", delta: 4 });
    expect(unsortedSlide.ok).toBe(true);
    expect(unsortedSlide.result.appliedDelta).toBe(2);
    const slidText = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8"));
    const slidU0 = slidText.items.find((x) => x.id === "u0");
    expect(slidU0.from).toBe(3);
    expect(slidU0.to).toBe(5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
