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

const writePcmWav = (filePath, durationS = 4, freq = 440, sampleRate = 16_000) => {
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
    const sample = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.35;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  writeFileSync(filePath, buf);
};

const createR2FixtureFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "r2-film-cli-e2e-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });

  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "r2-e2e-fixture-film",
        private: true,
        type: "module",
        "live-studio": {
          ratio: "9:16",
          camTimeline: "src/timeline/cam.json",
          shotsTimeline: "src/timeline/shots.json",
          timingTimeline: "src/timeline/timing.json",
          textTimeline: "src/timeline/text.json",
          lightsTimeline: "src/timeline/lights.json",
          adjustmentTimeline: "src/timeline/adjust.json",
          openfilmTimeline: "src/timeline/openfilm.json",
          soundTimeline: "src/timeline/audio.json",
          markersTimeline: "src/timeline/markers.json",
          sfx: "sound/sfx",
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 10;\n");
  writeFileSync(
    join(dir, "src/narration.txt"),
    "First look inside the engine room.\nEverything aligns cleanly now.\n",
  );
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 10, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  writeFileSync(
    join(dir, "src/timeline/cam.json"),
    JSON.stringify([
      { id: "cam-0", t: 0, p: [0, 2, 8], l: [0, 1, 0], fov: 50 },
      { id: "cam-1", t: 2, p: [1, 2, 6], l: [0, 1, 0], fov: 45 },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      { id: "shot-0", t: 0, name: "Intro" },
      { id: "shot-1", t: 4, name: "Reveal" },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ speeds: [], freezes: [], velocity: [] }),
  );
  writeFileSync(
    join(dir, "src/timeline/text.json"),
    JSON.stringify({
      items: [
        {
          id: "txt-0",
          kind: "text",
          preset: null,
          track: 0,
          from: 0.5,
          to: 2.5,
          text: "First look inside",
          size: 56,
          color: "#ffffff",
        },
        {
          id: "txt-1",
          kind: "text",
          preset: null,
          track: 0,
          from: 3.0,
          to: 5.0,
          text: "Everything aligns",
          size: 56,
          color: "#ffffff",
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ id: "light-0", t: 0, preset: "studio-three-point" }] }),
  );
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({
      items: [
        {
          id: "adj-0",
          name: "WarmFilm",
          from: 0,
          to: 10,
          track: 0,
          grade: {
            basic: { exposure: 8, contrast: 10, saturation: 12, vignette: 18 },
          },
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/openfilm.json"),
    JSON.stringify({
      items: [{ id: "of-0", asset: "text/looks/card", from: 0.5, to: 2.5 }],
    }),
  );
  writePcmWav(join(dir, "sound/sfx/bgm_loop.wav"), 6, 220);
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      tracks: [{ id: "trk-bgm", name: "BGM", role: "bgm" }, { id: "trk-empty", name: "Empty", role: "custom" }],
      beds: [
        {
          id: "bgm-1",
          name: "bgm_loop",
          track: "trk-bgm",
          from: 0,
          to: 6,
          start: 0,
          gain: -8,
          fadeIn: 0.2,
          fadeOut: 0.4,
        },
      ],
      sfx: [],
    }),
  );
  writeFileSync(join(dir, "src/timeline/markers.json"), JSON.stringify({ items: [] }));
  writeFileSync(
    join(dir, "renders/live/voice_map.json"),
    JSON.stringify({
      lines: [
        {
          id: "line-1",
          speaker: "narrator",
          text: "First look inside the engine room.",
          words: [
            { w: "First", s: 0.4, e: 0.7 },
            { w: "look", s: 0.7, e: 1.0 },
            { w: "inside", s: 1.0, e: 1.3 },
            { w: "the", s: 1.3, e: 1.45 },
            { w: "engine", s: 1.45, e: 1.85 },
            { w: "room.", s: 1.85, e: 2.2 },
          ],
        },
        {
          id: "line-2",
          speaker: "narrator",
          text: "Everything aligns cleanly now.",
          words: [
            { w: "Everything", s: 3.1, e: 3.6 },
            { w: "aligns", s: 3.6, e: 4.0 },
            { w: "cleanly", s: 4.0, e: 4.4 },
            { w: "now.", s: 4.4, e: 4.7 },
          ],
        },
      ],
    }),
  );
  return dir;
};

describe("Round 2 film CLI E2E", () => {
  let filmDir;
  let mp4Path;

  beforeAll(() => {
    filmDir = createR2FixtureFilm();
    mp4Path = join(filmDir, "renders/scope_clip.mp4");
    const ff = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=#7896b4:s=64x48:r=10:d=1.2",
        "-pix_fmt",
        "yuv420p",
        mp4Path,
      ],
      { encoding: "utf8", timeout: 20_000, windowsHide: true },
    );
    expect(ff.status, ff.stderr).toBe(0);
    expect(existsSync(mp4Path)).toBe(true);
  });

  afterAll(() => {
    if (filmDir) rmSync(filmDir, { recursive: true, force: true });
  });

  test("commands registry has >= 235 unique commands with 0 duplicates and help film --json exposes R2 surface", () => {
    const cmdsRes = runFilm(["commands", "--json"]);
    expect(cmdsRes.status, cmdsRes.stderr).toBe(0);
    const cmdsJson = JSON.parse(cmdsRes.stdout);
    expect(cmdsJson.ok).toBe(true);
    expect(cmdsJson.count).toBeGreaterThanOrEqual(235);
    const ids = cmdsJson.commands.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);

    const namespaces = new Set(cmdsJson.commands.map((c) => c.namespace));
    for (const ns of [
      "clip",
      "timeline",
      "trim",
      "sequence",
      "voice",
      "script",
      "project",
      "metadata",
      "colors",
      "perf",
      "jobs",
      "export",
    ]) {
      expect(namespaces.has(ns)).toBe(true);
    }

    const helpRes = runBun(["run", "help", "film", "--json"]);
    expect(helpRes.status, helpRes.stderr).toBe(0);
    const helpJson = JSON.parse(helpRes.stdout);
    expect(helpJson.success).toBe(true);
    const filmSpec = helpJson.data.commands[0];
    expect(filmSpec.id).toBe("film");
    expect(filmSpec.flags.some((f) => f.flag === "--expected-revision")).toBe(true);
    expect(filmSpec.flags.some((f) => f.flag === "--no-wait")).toBe(true);
    const subIds = new Set(filmSpec.subcommands.map((s) => s.id));
    for (const ns of [
      "clip",
      "timeline",
      "trim",
      "sequence",
      "voice",
      "script",
      "project",
      "metadata",
      "colors",
      "perf",
      "jobs",
      "export",
    ]) {
      expect(subIds.has(ns)).toBe(true);
    }
  }, 45_000);

  test("inspect revision and --expected-revision CAS guard accept matching and reject stale writes", () => {
    const revRes = runFilm(["inspect", "revision", "--film", filmDir, "--json"]);
    expect(revRes.status, `${revRes.stdout}\n${revRes.stderr}`).toBe(0);
    const revJson = JSON.parse(revRes.stdout);
    expect(revJson.ok).toBe(true);
    const rev0 = revJson.result.revision;
    expect(rev0).toMatch(/^[a-f0-9]{64}$/);

    const okCas = runFilm([
      "shots",
      "edit",
      "index=0",
      "name=IntroCAS",
      "--expected-revision",
      rev0,
      "--film",
      filmDir,
      "--json",
    ]);
    expect(okCas.status, `${okCas.stdout}\n${okCas.stderr}`).toBe(0);
    const okCasJson = JSON.parse(okCas.stdout);
    expect(okCasJson.ok).toBe(true);
    expect(okCasJson.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(okCasJson.revision).not.toBe(rev0);

    const staleCas = runFilm([
      "shots",
      "edit",
      "index=0",
      "name=ShouldReject",
      "--expected-revision",
      rev0,
      "--film",
      filmDir,
      "--json",
    ]);
    expect(staleCas.status).toBe(1);
    const staleJson = JSON.parse(staleCas.stdout);
    expect(staleJson.ok).toBe(false);
    expect(staleJson.code).toBe("REVISION_CONFLICT");
    expect(staleJson.details.expected).toBe(rev0);
    expect(staleJson.details.current).toBe(okCasJson.revision);

    const batchStale = runFilm(
      [
        "run",
        "-",
        "--atomic",
        "--expected-revision",
        rev0,
        "--no-wait",
        "--film",
        filmDir,
        "--json",
      ],
      {
        input: JSON.stringify({ id: "shots.edit", params: { index: 0, name: "BatchStale" } }),
      },
    );
    expect(batchStale.status).toBe(1);
    const batchJson = JSON.parse(batchStale.stdout);
    expect(batchJson.ok).toBe(false);
    expect(batchJson.code).toBe("REVISION_CONFLICT");
  }, 45_000);

  test("edit copy + pasteInsert + find, clip enable, and sequence simplify work end-to-end", () => {
    const copyRes = runFilm([
      "edit",
      "copy",
      "from=0",
      "to=2.6",
      'lanes=["text","cam"]',
      "slot=r2e2e",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(copyRes.status, `${copyRes.stdout}\n${copyRes.stderr}`).toBe(0);
    const copyJson = JSON.parse(copyRes.stdout);
    expect(copyJson.ok).toBe(true);
    expect(copyJson.result.counts.text).toBe(1);

    const pasteRes = runFilm([
      "edit",
      "pasteInsert",
      "at=6",
      'lanes=["text"]',
      "slot=r2e2e",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(pasteRes.status, `${pasteRes.stdout}\n${pasteRes.stderr}`).toBe(0);
    const pasteJson = JSON.parse(pasteRes.stdout);
    expect(pasteJson.ok).toBe(true);
    expect(pasteJson.result.pastedCounts.text).toBe(1);

    const findRes = runFilm([
      "edit",
      "find",
      'lanes=["text"]',
      "text=First",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(findRes.status, `${findRes.stdout}\n${findRes.stderr}`).toBe(0);
    const findJson = JSON.parse(findRes.stdout);
    expect(findJson.ok).toBe(true);
    expect(findJson.result.count).toBe(2);

    const disableRes = runFilm([
      "clip",
      "enable",
      "lane=openfilm",
      "id=of-0",
      "enabled=false",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(disableRes.status, `${disableRes.stdout}\n${disableRes.stderr}`).toBe(0);
    const disableJson = JSON.parse(disableRes.stdout);
    expect(disableJson.ok).toBe(true);
    expect(disableJson.result.updated[0].enabled).toBe(false);
    const openfilmAfter = JSON.parse(readFileSync(join(filmDir, "src/timeline/openfilm.json"), "utf8"));
    expect(openfilmAfter.items[0].enabled).toBe(false);

    const simpRes = runFilm([
      "sequence",
      "simplify",
      "removeDisabled=true",
      "removeEmptyTracks=true",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(simpRes.status, `${simpRes.stdout}\n${simpRes.stderr}`).toBe(0);
    const simpJson = JSON.parse(simpRes.stdout);
    expect(simpJson.ok).toBe(true);
    expect(simpJson.result.stats.removedDisabled).toBeGreaterThanOrEqual(1);
    expect(simpJson.result.stats.removedEmptyTracks).toBeGreaterThanOrEqual(1);
  }, 45_000);

  test("audio essential, voice inspect, script coverage, text charStyle/audit, adjust exportCube, export resolve, and standalone scopes consistency", () => {
    const presetsRes = runFilm(["audio", "essential", "presets", "--film", filmDir, "--json"]);
    expect(presetsRes.status, `${presetsRes.stdout}\n${presetsRes.stderr}`).toBe(0);
    const presetsJson = JSON.parse(presetsRes.stdout);
    expect(presetsJson.ok).toBe(true);
    expect(presetsJson.result.presets.some((p) => p.name === "bgm.warm-bed")).toBe(true);

    const applyRes = runFilm([
      "audio",
      "essential",
      "apply",
      "target=clip",
      "id=bgm-1",
      "preset=bgm.warm-bed",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(applyRes.status, `${applyRes.stdout}\n${applyRes.stderr}`).toBe(0);
    const applyJson = JSON.parse(applyRes.stdout);
    expect(applyJson.ok).toBe(true);
    expect(applyJson.result.filters.length).toBeGreaterThanOrEqual(1);

    const voiceRes = runFilm(["voice", "inspect", "--film", filmDir, "--json"]);
    expect(voiceRes.status, `${voiceRes.stdout}\n${voiceRes.stderr}`).toBe(0);
    const voiceJson = JSON.parse(voiceRes.stdout);
    expect(voiceJson.ok).toBe(true);
    expect(voiceJson.result.wordCount).toBe(10);
    expect(voiceJson.result.pauses.length).toBeGreaterThanOrEqual(1);

    const covRes = runFilm(["script", "coverage", "maxShotSec=3.5", "--film", filmDir, "--json"]);
    expect(covRes.status, `${covRes.stdout}\n${covRes.stderr}`).toBe(0);
    const covJson = JSON.parse(covRes.stdout);
    expect(covJson.ok).toBe(true);
    expect(covJson.result.totalScriptLines).toBe(2);
    expect(covJson.result.coveredScriptLines).toBe(2);

    const styleRes = runFilm([
      "text",
      "charStyle",
      "id=txt-0",
      "match=look",
      "color=#ffaa00",
      "bold=true",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(styleRes.status, `${styleRes.stdout}\n${styleRes.stderr}`).toBe(0);
    const styleJson = JSON.parse(styleRes.stdout);
    expect(styleJson.ok).toBe(true);
    expect(styleJson.result.runs).toHaveLength(1);

    const auditRes = runFilm(["text", "audit", "--film", filmDir, "--json"]);
    expect(auditRes.status, `${auditRes.stdout}\n${auditRes.stderr}`).toBe(0);
    const auditJson = JSON.parse(auditRes.stdout);
    expect(auditJson.ok).toBe(true);
    expect(auditJson.result.ok).toBe(true);
    expect(auditJson.result.summary.checked).toBeGreaterThanOrEqual(2);

    const cubeOut = join(filmDir, "renders/warm_film.cube");
    const cubeRes = runFilm([
      "adjust",
      "exportCube",
      "id=adj-0",
      "size=5",
      `out=${cubeOut}`,
      "title=WarmFilmTest",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(cubeRes.status, `${cubeRes.stdout}\n${cubeRes.stderr}`).toBe(0);
    const cubeJson = JSON.parse(cubeRes.stdout);
    expect(cubeJson.ok).toBe(true);
    expect(cubeJson.result.written).toBe(true);
    expect(cubeJson.result.entryCount).toBe(125);
    expect(cubeJson.result.leftOut).toContain("vignette");
    expect(readFileSync(cubeOut, "utf8")).toContain("LUT_3D_SIZE 5");

    const expRes = runFilm([
      "export",
      "resolve",
      "preset=yt-shorts-1080",
      "--film",
      filmDir,
      "--json",
    ]);
    expect(expRes.status, `${expRes.stdout}\n${expRes.stderr}`).toBe(0);
    const expJson = JSON.parse(expRes.stdout);
    expect(expJson.ok).toBe(true);
    expect(expJson.result.width).toBe(1080);
    expect(expJson.result.height).toBe(1920);
    expect(expJson.result.fps).toBe(30);

    const scopesRead = runFilm(
      [
        "scopes",
        "read",
        mp4Path,
        "--at",
        "0.2",
        "--waveform-mode=yc",
        "--parade-mode=yuv",
        "--include-hls",
        "--json",
      ],
      { cwd: REPO_ROOT },
    );
    expect(scopesRead.status, `${scopesRead.stdout}\n${scopesRead.stderr}`).toBe(0);
    const scopesReadJson = JSON.parse(scopesRead.stdout);
    expect(scopesReadJson.ok).toBe(true);
    expect(scopesReadJson.result.scopes.waveform.mode).toBe("yc");
    expect(scopesReadJson.result.scopes.waveform.paradeMode).toBe("yuv");
    expect(scopesReadJson.result.scopes.vectorscopeHls).toBeDefined();
    expect(scopesReadJson.result.scopes.tonalZones).toBeDefined();
    expect(scopesReadJson.result.scopes.clippingGrid).toHaveLength(3);

    const scopesCons = runFilm(
      ["scopes", "consistency", mp4Path, 'frames=[0.1,0.5,0.9]', "cols=16", "--json"],
      { cwd: REPO_ROOT },
    );
    expect(scopesCons.status, `${scopesCons.stdout}\n${scopesCons.stderr}`).toBe(0);
    const scopesJson = JSON.parse(scopesCons.stdout);
    expect(scopesJson.ok).toBe(true);
    expect(scopesJson.result.verdict).toBe("stable");
    expect(scopesJson.result.frameCount).toBe(3);
  }, 45_000);
});
