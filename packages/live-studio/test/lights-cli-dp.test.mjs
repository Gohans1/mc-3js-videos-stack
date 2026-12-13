import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GOBO_PRESET_IDS, LIGHT_PRESET_IDS } from "film-stage/lights-meta";

import { buildFilmRegistry, runFilmCli } from "../film.mjs";
import { buildCliInvocation } from "../src/cli-catalog.ts";
import { UsageError } from "../src/film-engine/args.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-lights-dp-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-lights-dp",
      "live-studio": {
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        lightsTimeline: "src/timeline/lights.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 12, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "c0", t: 0, p: [0, 1.6, 5], l: [0, 1.2, 0], fov: 50 },
      { id: "c1", t: 4, cut: true, p: [4, 1.6, 0], l: [0, 1.2, 0], fov: 35 },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "s0", t: 0, name: "Wide" },
      { id: "s1", t: 4, name: "Close" },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ speeds: [], freezes: [], velocity: [] }),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({
      target: [0, 1.2, 0],
      keys: [{ id: "lk0", t: 0, preset: "photoreal-office", exposure: 1, practicals: [] }],
    }),
  );
  return dir;
};

const readLights = (dir) => JSON.parse(readFileSync(join(dir, "src/timeline/lights.json"), "utf8"));

test("lights.presets lists photoreal presets first with mood, ratio, kelvin, kelvinPairs, and gobos", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const all = await run("lights.presets", {});
    expect(all.ok).toBe(true);
    expect(all.result.count).toBe(LIGHT_PRESET_IDS.length);
    const firstSeven = all.result.presets.slice(0, 7).map((p) => p.id);
    expect(firstSeven).toEqual([
      "photoreal-sunlit",
      "photoreal-office",
      "photoreal-corridor",
      "photoreal-night-street",
      "photoreal-golden-hour",
      "photoreal-overcast",
      "photoreal-thriller-interior",
    ]);
    expect(all.result.presets[0].photoreal).toBe(true);
    expect(typeof all.result.presets[0].key.kelvin).toBe("number");
    expect(typeof all.result.presets[0].estimatedRatio).toBe("number");
    expect(all.result.kelvinPairs.length).toBeGreaterThanOrEqual(7);
    expect(all.result.gobos).toEqual([...GOBO_PRESET_IDS]);

    const onlyPhoto = await run("lights.presets", { photorealOnly: true, search: "thriller" });
    expect(onlyPhoto.ok).toBe(true);
    expect(onlyPhoto.result.presets.map((p) => p.id)).toEqual(["photoreal-thriller-interior"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lights.upstage computes camera-relative upstage rig from cam.json and creates or updates keys", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const res0 = await run("lights.upstage", {
      at: 0,
      side: "right",
      pattern: "upstage",
      ratio: "8:1",
      pair: "office-cool-warm",
      indoor: true,
      rim: true,
      warmEdge: false,
    });
    expect(res0.ok).toBe(true);
    expect(res0.result.deltaAz).toBe(115);
    expect(res0.result.key.key.azimuth).toBe(115);
    expect(res0.result.key.fill.negativeFill).toBe(true);
    expect(res0.result.key.rim.enabled).toBe(true);
    expect(res0.result.key.world.environmentIntensity).toBeLessThanOrEqual(0.18);

    const resWarm = await run("lights.upstage", {
      at: 0,
      side: "right",
      pattern: "upstage",
      ratio: "8:1",
      pair: "office-cool-warm",
      indoor: true,
      warmEdge: true,
    });
    expect(resWarm.ok).toBe(true);
    expect(resWarm.result.key.fill.enabled).toBe(true);
    expect(resWarm.result.key.fill.negativeFill).toBe(false);
    expect(resWarm.result.key.fill.intensity).toBeGreaterThan(0);

    writeFileSync(
      join(dir, "src/timeline/cam.json"),
      JSON.stringify({
        keys: [
          { id: "c0", t: 0, p: [0, 1.6, 5], l: [0, 1.2, 0], fov: 50 },
          { id: "c1", t: 4, cut: true, p: [4, 1.6, 0], l: [0, 1.2, 0], fov: 35 },
        ],
      }),
    );

    const res4 = await run("lights.upstage", {
      t: 4,
      cut: true,
      pattern: "rembrandt",
      side: "left",
      ratio: 4,
      pair: "tungsten-moon",
      exposure: 1.25,
    });
    expect(res4.ok).toBe(true);
    expect(res4.result.deltaAz).toBe(-55);
    expect(res4.result.key.key.azimuth).toBe(35);
    expect(res4.result.key.cut).toBe(true);
    expect(res4.result.key.exposure).toBe(1.25);

    const doc = readLights(dir);
    expect(doc.keys).toHaveLength(2);
    expect(doc.keys[1].t).toBe(4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lights.stops and lights.edit stops adjust exposure in EV stops", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const up = await run("lights.stops", { index: 0, stops: 1 });
    expect(up.ok).toBe(true);
    expect(up.result.previousExposure).toBe(1);
    expect(up.result.exposure).toBe(2);

    const down = await run("lights.stops", { index: 0, stops: -0.5 });
    expect(down.ok).toBe(true);
    expect(down.result.exposure).toBeCloseTo(Math.SQRT2, 4);

    const editStops = await run("lights.edit", { index: 0, stops: -0.5 });
    expect(editStops.ok).toBe(true);
    expect(editStops.result.key.exposure).toBeCloseTo(1, 4);

    await run("lights.edit", { index: 0, exposure: 2 });
    await run("lights.add", { t: 5, key: { intensity: 1.5 } });
    const inherited = await run("lights.stops", { at: 5, stops: 1 });
    expect(inherited.ok).toBe(true);
    expect(inherited.result.previousExposure).toBe(2);
    expect(inherited.result.exposure).toBe(4);

    const inheritedEdit = await run("lights.edit", { at: 5, stops: -1 });
    expect(inheritedEdit.ok).toBe(true);
    expect(inheritedEdit.result.key.exposure).toBe(2);

    await expect(run("lights.edit", { index: 0, exposure: 1.5, stops: 1 })).rejects.toThrow(
      UsageError,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lights.practical.add/edit handle gobo on spot, reject gobo on non-spot, and lights.practical.carry builds motivated rigs", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    await expect(
      run("lights.practical.add", {
        keyIndex: 0,
        id: "bad-pt",
        kind: "point",
        practicalAt: [0, 2, 0],
        gobo: "blinds",
      }),
    ).rejects.toThrow(UsageError);

    const defaultPt = await run("lights.practical.add", {
      keyIndex: 0,
      id: "pt-default",
      kind: "point",
      practicalAt: [0, 1.5, 0],
    });
    expect(defaultPt.ok).toBe(true);
    expect(defaultPt.result.practical.decay).toBe(2);

    const spotAdd = await run("lights.practical.add", {
      keyIndex: 0,
      id: "win-spot",
      kind: "spot",
      practicalAt: [3, 2.6, 0],
      target: [0, 0.8, 0],
      castShadow: true,
      gobo: "blinds",
    });
    expect(spotAdd.ok).toBe(true);
    expect(spotAdd.result.practical.gobo).toBe("blinds");

    const spotClear = await run("lights.practical.edit", {
      keyIndex: 0,
      practicalId: "win-spot",
      gobo: null,
    });
    expect(spotClear.ok).toBe(true);
    expect(spotClear.result.practical.gobo).toBeUndefined();

    const carriedLamp = await run("lights.practical.carry", {
      keyIndex: 0,
      id: "desk-lamp",
      kind: "table-lamp",
      practicalAt: [1.5, 1.1, 0.4],
      subjectPos: [0, 1.4, 0],
      kelvin: 2700,
    });
    expect(carriedLamp.ok).toBe(true);
    expect(carriedLamp.result.addedCount).toBe(2);
    expect(carriedLamp.result.practicals.map((p) => p.id)).toEqual(["desk-lamp", "desk-lamp-carrier"]);

    const carriedPortal = await run("lights.practical.carry", {
      keyIndex: 0,
      id: "office-win",
      kind: "window-portal",
      practicalAt: [-4, 2, 0],
      subjectPos: [0, 1.2, 0],
      gobo: "window",
      castShadow: true,
    });
    expect(carriedPortal.ok).toBe(true);
    expect(carriedPortal.result.addedCount).toBe(2);
    expect(carriedPortal.result.practicals[0].kind).toBe("area");
    expect(carriedPortal.result.practicals[1].gobo).toBe("window");

    const replaced = await run("lights.practical.carry", {
      keyIndex: 0,
      id: "desk-lamp",
      kind: "table-lamp",
      practicalAt: [1.8, 1.1, 0.4],
      subjectPos: [0, 1.4, 0],
      intensity: 6,
    });
    expect(replaced.ok).toBe(true);
    const doc = readLights(dir);
    expect(doc.keys[0].practicals.filter((p) => p.id === "desk-lamp")).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lights.sun-arc generates continuous solar/lunar keyframes and validates ranges", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await buildFilmRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const arc = await run("lights.sun-arc", {
      from: 2,
      to: 10,
      fromHour: 6,
      toHour: 22,
      steps: 5,
      cutStart: true,
    });
    expect(arc.ok).toBe(true);
    expect(arc.result.count).toBe(5);
    expect(arc.result.keys[0].t).toBe(2);
    expect(arc.result.keys[0].cut).toBe(true);
    expect(arc.result.keys[4].t).toBe(10);
    expect(arc.result.phases).toEqual(["dawn", "day", "day", "golden", "night"]);

    const doc = readLights(dir);
    expect(doc.keys).toHaveLength(6);
    expect(doc.keys[1].key.elevation).toBeLessThan(doc.keys[2].key.elevation);

    await expect(
      run("lights.sun-arc", { from: 8, to: 4, fromHour: 6, toHour: 18 }),
    ).rejects.toThrow(UsageError);

    await run("lights.practical.add", {
      keyIndex: 0,
      id: "keep-lamp",
      kind: "point",
      practicalAt: [1, 1.2, 1],
    });
    const replaceZero = await run("lights.sun-arc", {
      from: 0,
      to: 10,
      fromHour: 8,
      toHour: 16,
      steps: 3,
      cutStart: false,
      replaceRange: true,
    });
    expect(replaceZero.ok).toBe(true);
    expect(replaceZero.result.keys[0].practicals.map((p) => p.id)).toEqual(["keep-lamp"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli-catalog exposes render --false-color and qc lighting subcommand cleanly", () => {
  const renderInv = buildCliInvocation({
    commandId: "render",
    args: { target: "stills" },
    flags: { "--check": "lighting", "--false-color": true },
  });
  expect(renderInv.validationErrors).toEqual([]);
  expect(renderInv.argvTokens).toEqual(["stills", "--check", "lighting", "--false-color"]);

  const qcInv = buildCliInvocation({
    commandId: "qc",
    subcommandPath: ["lighting"],
    args: { targets: ["renders/final.mp4"] },
    flags: { "--strict": true, "--json": true },
  });
  expect(qcInv.validationErrors).toEqual([]);
  expect(qcInv.argvTokens).toEqual(["lighting", "renders/final.mp4", "--strict", "--json"]);
});

test("runFilmCli resolves lights shortcut verbs end-to-end with --offline", async () => {
  const dir = makeTempFilm();
  const prevExitCode = process.exitCode;
  const origWrite = process.stdout.write.bind(process.stdout);
  let out = "";
  process.stdout.write = (chunk) => {
    out += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  };
  try {
    const code = await runFilmCli(["lights", "presets", "photorealOnly=true", "--film", dir, "--offline", "--json"]);
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed.ok).toBe(true);
    expect(parsed.result.count).toBe(7);

    out = "";
    const stopsCode = await runFilmCli(["lights", "stops", "index=0", "stops=1", "--film", dir, "--offline", "--json"]);
    expect(stopsCode).toBe(0);
    expect(JSON.parse(out).result.exposure).toBe(2);
  } finally {
    process.stdout.write = origWrite;
    process.exitCode = prevExitCode;
    rmSync(dir, { recursive: true, force: true });
  }
});
