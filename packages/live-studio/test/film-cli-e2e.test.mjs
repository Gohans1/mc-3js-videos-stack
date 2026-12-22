import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "../../..");

const runBun = (args, { cwd = REPO_ROOT, input } = {}) =>
  spawnSync(process.execPath, args, {
    cwd,
    input,
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });

const runFilm = (args, opts) => runBun(["run", "film", ...args], opts);

const writePcmWav = (filePath, durationS = 2, freq = 440, sampleRate = 16_000) => {
  const numSamples = Math.floor(durationS * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.4;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  writeFileSync(filePath, buf);
};

const createFixtureFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "film-cli-e2e-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });

  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "e2e-fixture-film",
        private: true,
        type: "module",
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
      },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 12, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([{ id: "cam-0", t: 0, p: [0, 2, 8], l: [0, 1, 0], fov: 50 }]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "shot-0", t: 0, name: "Intro" },
      { id: "shot-1", t: 5, name: "Reveal" },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ speeds: [], freezes: [], velocity: [] }),
  );
  writeFileSync(join(dir, "src/timeline/text.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ id: "light-0", t: 0, preset: "studio-three-point" }] }),
  );
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writePcmWav(join(dir, "sound/sfx/bgm_loop.wav"), 8, 220);
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      beds: [{ id: "bgm-1", name: "bgm_loop", from: 0, to: 8, start: 0, gain: -6, fadeIn: 0.2, fadeOut: 0.5 }],
      sfx: [],
    }),
  );
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        {
          id: "line-1", s: 0.5, e: 2.4,
          text: "First look inside the engine room",
          words: [
            { w: "First", s: 0.5, e: 0.8 },
            { w: "look", s: 0.8, e: 1.1 },
            { w: "inside", s: 1.1, e: 1.45 },
            { w: "the", s: 1.45, e: 1.6 },
            { w: "engine", s: 1.6, e: 2.0 },
            { w: "room", s: 2.0, e: 2.4 },
          ],
        },
        {
          id: "line-2", s: 3.1, e: 4.5,
          text: "Everything aligns cleanly",
          words: [
            { w: "Everything", s: 3.1, e: 3.6 },
            { w: "aligns", s: 3.6, e: 4.0 },
            { w: "cleanly", s: 4.0, e: 4.5 },
          ],
        },
      ],
    }),
  );
  return dir;
};

describe("bun run film CLI E2E", () => {
  let filmDir;
  let pngPath;

  beforeAll(() => {
    filmDir = createFixtureFilm();
    pngPath = join(filmDir, "renders/test_frame.png");
    const ff = spawnSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=#b4785a:s=64x48", "-frames:v", "1", pngPath],
      { encoding: "utf8", timeout: 15_000, windowsHide: true },
    );
    expect(ff.status, ff.stderr).toBe(0);
    expect(existsSync(pngPath)).toBe(true);
  });

  afterAll(() => {
    if (filmDir) rmSync(filmDir, { recursive: true, force: true });
  });

  test("help and discovery list >= 100 commands and integrate with bun run help", () => {
    const helpRes = runFilm(["--help"]);
    expect(helpRes.status, helpRes.stderr).toBe(0);
    expect(helpRes.stdout).toContain("AI-first film timeline engine");

    const cmdsRes = runFilm(["commands", "--json"]);
    expect(cmdsRes.status, cmdsRes.stderr).toBe(0);
    const cmdsJson = JSON.parse(cmdsRes.stdout);
    expect(cmdsJson.ok).toBe(true);
    expect(cmdsJson.count).toBeGreaterThanOrEqual(130);
    const ids = new Set(cmdsJson.commands.map((c) => c.id));
    for (const id of [
      "cam.cut",
      "audio.duck",
      "scopes.read",
      "edit.rippleShift",
      "markers.exportCsv",
      "recover.snapshot",
      "recover.undo",
      "openfilm.list",
      "openfilm.add",
      "openfilm.edit",
      "openfilm.move",
      "openfilm.remove",
    ]) {
      expect(ids.has(id)).toBe(true);
    }

    const descRes = runFilm(["describe", "cam.cut", "--film", filmDir, "--json"]);
    expect(descRes.status, descRes.stderr).toBe(0);
    const descJson = JSON.parse(descRes.stdout);
    expect(descJson.ok).toBe(true);
    expect(descJson.id).toBe("cam.cut");
    expect(descJson.enabled).toEqual({ ok: true });

    const helpFilmJson = runBun(["run", "help", "film", "--json"]);
    expect(helpFilmJson.status, helpFilmJson.stderr).toBe(0);
    const helpFilmData = JSON.parse(helpFilmJson.stdout);
    expect(helpFilmData.success).toBe(true);
    expect(helpFilmData.data.commands).toHaveLength(1);
    expect(helpFilmData.data.commands[0].id).toBe("film");
    expect(helpFilmData.data.commands[0].availableHere).toBe(true);

    const helpAllJson = runBun(["run", "help", "--json"]);
    expect(helpAllJson.status, helpAllJson.stderr).toBe(0);
    const helpAllData = JSON.parse(helpAllJson.stdout);
    const filmEntries = helpAllData.data.commands.filter((c) => c.id === "film");
    expect(filmEntries).toHaveLength(1);
    expect(filmEntries[0].availableHere).toBe(true);

    const tplFilmCmds = runFilm(["commands", "--json"], {
      cwd: join(REPO_ROOT, "templates/film"),
    });
    expect(tplFilmCmds.status, tplFilmCmds.stderr).toBe(0);
    expect(JSON.parse(tplFilmCmds.stdout).count).toBeGreaterThanOrEqual(130);
  }, 45_000);

  test("cam cut/orbit, text fromVoice, audio duck, markers exportCsv, and scopes work end-to-end", () => {
    const cutRes = runFilm([
      "cam",
      "cut",
      "t=2.5",
      "p=[0,2,5]",
      "l=[0,1,0]",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(cutRes.status, cutRes.stderr).toBe(0);
    const cutJson = JSON.parse(cutRes.stdout);
    expect(cutJson.ok).toBe(true);

    const orbitRes = runFilm([
      "cam",
      "orbit",
      "target=[0,1,0]",
      "radius=4",
      "from=3",
      "to=6",
      "steps=4",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(orbitRes.status, orbitRes.stderr).toBe(0);
    const orbitJson = JSON.parse(orbitRes.stdout);
    expect(orbitJson.ok).toBe(true);

    const camSaved = JSON.parse(readFileSync(join(filmDir, "src/timeline/cam.json"), "utf8"));
    const cutKey = camSaved.find((k) => k.t === 2.5 && k.cut === true);
    const holdKey = camSaved.find((k) => k.t === 2.499);
    expect(cutKey).toBeDefined();
    expect(holdKey).toBeDefined();
    expect(holdKey.id).toBe(cutKey.tailId);
    expect(camSaved.filter((k) => k.t >= 3 && k.t <= 6).length).toBe(5);

    const textRes = runFilm(["text", "fromVoice", "--film", filmDir, "--json"]);
    expect(textRes.status, textRes.stderr).toBe(0);
    const textJson = JSON.parse(textRes.stdout);
    expect(textJson.ok).toBe(true);
    expect(textJson.result.count).toBeGreaterThanOrEqual(2);
    const textSaved = JSON.parse(readFileSync(join(filmDir, "src/timeline/text.json"), "utf8"));
    expect(textSaved.items.length).toBeGreaterThanOrEqual(2);
    expect(textSaved.items[0].to).toBeGreaterThan(textSaved.items[0].from);

    const duckRes = runFilm([
      "audio",
      "duck",
      "id=bgm-1",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(duckRes.status, `${duckRes.stdout}\n${duckRes.stderr}`).toBe(0);
    const duckJson = JSON.parse(duckRes.stdout);
    expect(duckJson.ok).toBe(true);
    const audioSaved = JSON.parse(readFileSync(join(filmDir, "src/timeline/audio.json"), "utf8"));
    const bgm = audioSaved.beds.find((b) => b.id === "bgm-1");
    expect(Array.isArray(bgm.gainKeys)).toBe(true);
    expect(bgm.gainKeys.length).toBeGreaterThanOrEqual(4);
    expect(bgm.gainKeys.some((k) => k.gain < 0)).toBe(true);

    const m1 = runFilm([
      "markers",
      "add",
      "t=1.25",
      "name==CMD('calc')",
      "comment=+1+1",
      "author= @evil",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(m1.status, m1.stderr).toBe(0);
    expect(JSON.parse(m1.stdout).ok).toBe(true);

    const csvOut = join(filmDir, "renders/markers.csv");
    const csvRes = runFilm([
      "markers",
      "exportCsv",
      `file=${csvOut}`,
      "--film",
      filmDir,
      "--json",
    ]);
    expect(csvRes.status, csvRes.stderr).toBe(0);
    const csvJson = JSON.parse(csvRes.stdout);
    expect(csvJson.ok).toBe(true);
    const csvText = readFileSync(csvOut, "utf8");
    expect(csvText).toContain("'=CMD('calc')");
    expect(csvText).toContain("'+1+1");
    expect(csvText).toContain("' @evil");

    const scopesRes = runFilm(["scopes", pngPath, "--cols", "16", "--compare", pngPath, "--json"], {
      cwd: REPO_ROOT,
    });
    expect(scopesRes.status, scopesRes.stderr).toBe(0);
    const scopesJson = JSON.parse(scopesRes.stdout);
    expect(scopesJson.ok).toBe(true);
    expect(scopesJson.result.scopes.dimensions.width).toBe(64);
    expect(scopesJson.result.scopes.dimensions.height).toBe(48);
    expect(scopesJson.result.scopes.waveform.cols).toBe(16);
    expect(scopesJson.result.scopes.waveform.luma).toHaveLength(16);
    expect(scopesJson.result.scopes.waveform.parade.r).toHaveLength(16);
    expect(scopesJson.result.scopes.histogram.luma.bins).toHaveLength(256);
    expect(scopesJson.result.scopes.vectorscope).toBeDefined();
    expect(typeof scopesJson.result.scopes.vectorscope.skinToneLinePct).toBe("number");
    expect(scopesJson.result.comparison).toBeDefined();
  }, 45_000);

  test("openfilm add/edit/move/remove and recover snapshot/undo work end-to-end", () => {
    const addRes = runFilm([
      "openfilm",
      "add",
      "asset=vfx/spark",
      "from=1",
      "to=3",
      "opacity=0.8",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(addRes.status, `${addRes.stdout}\n${addRes.stderr}`).toBe(0);
    const addJson = JSON.parse(addRes.stdout);
    expect(addJson.ok).toBe(true);
    const itemId = addJson.result.id;
    expect(typeof itemId).toBe("string");

    const editRes = runFilm([
      "openfilm",
      "edit",
      `id=${itemId}`,
      "opacity=0.5",
      "blend=screen",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(editRes.status, `${editRes.stdout}\n${editRes.stderr}`).toBe(0);
    const editJson = JSON.parse(editRes.stdout);
    expect(editJson.ok).toBe(true);
    expect(editJson.result.item.opacity).toBe(0.5);
    expect(editJson.result.item.blend).toBe("screen");

    const moveRes = runFilm([
      "openfilm",
      "move",
      `id=${itemId}`,
      "to=2.5",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(moveRes.status, moveRes.stderr).toBe(0);
    const moveJson = JSON.parse(moveRes.stdout);
    expect(moveJson.result.from).toBe(2.5);
    expect(moveJson.result.to).toBe(4.5);

    const openfilmPath = join(filmDir, "src/timeline/openfilm.json");
    const savedBeforeRemove = JSON.parse(readFileSync(openfilmPath, "utf8"));
    expect(savedBeforeRemove.items).toHaveLength(1);

    const removeRes = runFilm([
      "openfilm",
      "remove",
      `id=${itemId}`,
      "--film",
      filmDir,
      "--json",
    ]);
    expect(removeRes.status, removeRes.stderr).toBe(0);
    expect(JSON.parse(removeRes.stdout).result.removed).toBe(1);
    expect(JSON.parse(readFileSync(openfilmPath, "utf8")).items).toHaveLength(0);

    const snapRes = runFilm([
      "recover",
      "snapshot",
      "reason=e2e-checkpoint",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(snapRes.status, `${snapRes.stdout}\n${snapRes.stderr}`).toBe(0);
    expect(JSON.parse(snapRes.stdout).ok).toBe(true);

    const camPath = join(filmDir, "src/timeline/cam.json");
    const camBeforeMut = JSON.parse(readFileSync(camPath, "utf8"));
    const mutRes = runFilm([
      "cam",
      "add",
      "t=7.5",
      "p=[1,3,5]",
      "l=[0,1,0]",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(mutRes.status, mutRes.stderr).toBe(0);
    expect(JSON.parse(readFileSync(camPath, "utf8")).length).toBe(camBeforeMut.length + 1);

    const undoRes = runFilm(["recover", "undo", "--film", filmDir, "--json"]);
    expect(undoRes.status, `${undoRes.stdout}\n${undoRes.stderr}`).toBe(0);
    const undoJson = JSON.parse(undoRes.stdout);
    expect(undoJson.ok).toBe(true);
    expect(undoJson.result.undoneId).toBeDefined();
    expect(JSON.parse(readFileSync(camPath, "utf8")).length).toBe(camBeforeMut.length);
  }, 45_000);

  test("run --atomic supports --dry-run (zero disk mutation), atomic commit, and full rollback on failure", () => {
    const camPath = join(filmDir, "src/timeline/cam.json");
    const shotsPath = join(filmDir, "src/timeline/shots.json");
    const camBeforeDry = readFileSync(camPath, "utf8");
    const shotsBeforeDry = readFileSync(shotsPath, "utf8");

    const dryInput = [
      JSON.stringify({ id: "cam.add", params: { t: 9, p: [1, 2, 3], l: [0, 0, 0] } }),
      JSON.stringify({ id: "shots.edit", params: { index: 0, name: "DryRenamed" } }),
    ].join("\n");

    const dryRes = runFilm(
      ["run", "-", "--atomic", "--dry-run", "--diff", "--film", filmDir, "--json"],
      { input: dryInput },
    );
    expect(dryRes.status, dryRes.stderr).toBe(0);
    const dryJson = JSON.parse(dryRes.stdout);
    expect(dryJson.ok).toBe(true);
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.diff).toBeDefined();
    expect(readFileSync(camPath, "utf8")).toBe(camBeforeDry);
    expect(readFileSync(shotsPath, "utf8")).toBe(shotsBeforeDry);

    const failInput = [
      JSON.stringify({ id: "cam.add", params: { t: 9.5, p: [2, 2, 2], l: [0, 0, 0] } }),
      JSON.stringify({ id: "shots.edit", params: { index: 999, name: "NonExistent" } }),
    ].join("\n");

    const failRes = runFilm(
      ["run", "-", "--atomic", "--film", filmDir, "--json"],
      { input: failInput },
    );
    expect(failRes.status).toBe(1);
    const failJson = JSON.parse(failRes.stdout);
    expect(failJson.ok).toBe(false);
    expect(readFileSync(camPath, "utf8")).toBe(camBeforeDry);
    expect(readFileSync(shotsPath, "utf8")).toBe(shotsBeforeDry);

    const commitInput = [
      JSON.stringify({ id: "cam.add", params: { t: 10, p: [3, 3, 3], l: [0, 0, 0] } }),
      JSON.stringify({ id: "shots.edit", params: { index: 1, name: "RevealCommitted" } }),
    ].join("\n");

    const commitRes = runFilm(
      ["run", "-", "--atomic", "--diff", "--film", filmDir, "--json"],
      { input: commitInput },
    );
    expect(commitRes.status, commitRes.stderr).toBe(0);
    const commitJson = JSON.parse(commitRes.stdout);
    expect(commitJson.ok).toBe(true);
    expect(commitJson.dryRun).toBe(false);

    const camAfter = JSON.parse(readFileSync(camPath, "utf8"));
    const shotsAfter = JSON.parse(readFileSync(shotsPath, "utf8"));
    expect(camAfter.some((k) => k.t === 10)).toBe(true);
    expect(shotsAfter[1].name).toBe("RevealCommitted");
  }, 45_000);

  test("enforces deterministic exit codes: 0 success, 1 op/data/offline error, 2 usage error", () => {
    const okHealth = runFilm(["inspect", "health", "--film", filmDir, "--json"]);
    expect(okHealth.status, `${okHealth.stdout}\n${okHealth.stderr}`).toBe(0);
    expect(JSON.parse(okHealth.stdout).ok).toBe(true);

    const audioPath = join(filmDir, "src/timeline/audio.json");
    const origAudio = readFileSync(audioPath, "utf8");
    try {
      const brokenAudio = JSON.parse(origAudio);
      brokenAudio.sfx.push({ id: "missing-sfx", name: "does_not_exist_anywhere", at: 1, gain: -3 });
      writeFileSync(audioPath, JSON.stringify(brokenAudio));

      const failHealth = runFilm(["inspect", "health", "--film", filmDir, "--json"]);
      expect(failHealth.status).toBe(1);
      expect(JSON.parse(failHealth.stdout).ok).toBe(false);

      const allowOfflineHealth = runFilm([
        "inspect",
        "health",
        "--allow-offline",
        "--film",
        filmDir,
        "--json",
      ]);
      expect(allowOfflineHealth.status, allowOfflineHealth.stderr).toBe(0);
    } finally {
      writeFileSync(audioPath, origAudio);
    }

    const missingTarget = runFilm([
      "shots",
      "edit",
      "index=999",
      "name=Nope",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(missingTarget.status).toBe(1);
    expect(JSON.parse(missingTarget.stdout).ok).toBe(false);

    const unknownCmd = runFilm(["exec", "no.such.command", "--film", filmDir, "--json"]);
    expect(unknownCmd.status).toBe(2);
    expect(JSON.parse(unknownCmd.stdout).ok).toBe(false);

    const noArgs = runFilm([]);
    expect(noArgs.status).toBe(2);

    const unknownDomain = runFilm(["bogusdomain", "list", "--film", filmDir, "--json"]);
    expect(unknownDomain.status).toBe(2);
    expect(JSON.parse(unknownDomain.stdout).ok).toBe(false);

    const badParamToken = runFilm(["cam", "list", "not_a_kv", "--film", filmDir]);
    expect(badParamToken.status).toBe(2);
  }, 45_000);
});
