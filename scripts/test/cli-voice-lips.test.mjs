import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { mouthCues } from "../../packages/live-studio/src/lips.ts";
import { MOUTH_MAP, mouthFaults, rhubarbPath } from "../../packages/live-studio/src/mouth-map.mjs";

const REPO = resolve(import.meta.dir, "../..");
const LIPS_CLI = join(REPO, "scripts/voice/lips.ts");
const REAL_RHUBARB = rhubarbPath();

let suiteRoot = "";
let stubRhubarb = "";
let stubFfmpeg = "";

function makeSilenceWav(seconds = 0.25, sampleRate = 16000) {
  const numSamples = Math.max(1, Math.floor(seconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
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
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function makeToneWav(seconds = 0.4, sampleRate = 16000, freq = 320) {
  const buf = makeSilenceWav(seconds, sampleRate);
  const numSamples = (buf.length - 44) / 2;
  for (let i = 0; i < numSamples; i++) {
    const amp = Math.sin((2 * Math.PI * freq * i) / sampleRate) * (i % 3200 < 2200 ? 0.45 : 0.02);
    buf.writeInt16LE(Math.round(amp * 32767), 44 + i * 2);
  }
  return buf;
}

function makeFilm(prefix = "cli-voice-lips-") {
  const dir = mkdtempSync(join(suiteRoot, prefix));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "probe-film", private: true }));
  return dir;
}

const writeEdit = (film, edit) => writeFileSync(join(film, "src/edit.json"), JSON.stringify(edit));
const runLips = (args = [], opts = {}) =>
  spawnSync(process.execPath, [LIPS_CLI, ...args], { cwd: opts.cwd ?? REPO, env: { ...process.env, ...opts.env }, encoding: "utf8" });

async function withStudioServer(film, fn) {
  const events = [];
  const srv = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try { events.push(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch {}
    res.writeHead(200).end("ok");
  });
  await new Promise((done) => srv.listen(0, "127.0.0.1", done));
  writeFileSync(join(film, "renders/live/studio.json"), JSON.stringify({ port: srv.address().port }));
  try { return await fn(events); } finally { srv.close(); }
}

function compileStubs() {
  const binDir = join(suiteRoot, "bin");
  mkdirSync(binDir, { recursive: true });
  const ext = process.platform === "win32" ? ".exe" : "";
  const rSrc = join(suiteRoot, "stub-rhubarb.ts");
  writeFileSync(
    rSrc,
    `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const val = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const out = val("-o"), d = val("-d"), r = val("-r"), audio = args.at(-1);
const dialog = d ? readFileSync(d, "utf8") : undefined;
if (process.env.STUB_RHUBARB_LOG) appendFileSync(process.env.STUB_RHUBARB_LOG, JSON.stringify({ recognizer: r, dialog, audio }) + "\\n");
const fails = (process.env.STUB_RHUBARB_FAIL_MATCH ?? "").split(",").filter(Boolean);
if ((audio && fails.some((s) => audio.includes(s))) || (dialog && fails.some((s) => dialog.includes(s)))) process.exit(1);
if (process.env.STUB_RHUBARB_EMPTY === "1") { if (out) writeFileSync(out, JSON.stringify({ mouthCues: [] })); process.exit(0); }
if (out) writeFileSync(out, JSON.stringify({ mouthCues: [{ start: 0, end: 0.1, value: "X" }, { start: 0.1, end: 0.22, value: "B" }, { start: 0.22, end: 0.3, value: "X" }] }));
`,
  );
  stubRhubarb = join(binDir, `rhubarb${ext}`);
  if (spawnSync("bun", ["build", "--compile", rSrc, "--outfile", stubRhubarb], { cwd: suiteRoot }).status !== 0) throw new Error("stub rhubarb build failed");

  const fSrc = join(suiteRoot, "stub-ffmpeg.ts");
  writeFileSync(
    fSrc,
    `import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), i = args.indexOf("-i"), input = i >= 0 ? args[i + 1] : undefined, out = args.at(-1);
if (process.env.STUB_FFMPEG_LOG) appendFileSync(process.env.STUB_FFMPEG_LOG, JSON.stringify({ input, out }) + "\\n");
if (!input || !existsSync(input)) process.exit(1);
const wav = Buffer.alloc(44 + 3200);
wav.write("RIFF", 0); wav.writeUInt32LE(3236, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(3200, 40);
if (out) writeFileSync(out, wav);
`,
  );
  stubFfmpeg = join(binDir, `ffmpeg${ext}`);
  if (spawnSync("bun", ["build", "--compile", fSrc, "--outfile", stubFfmpeg], { cwd: suiteRoot }).status !== 0) throw new Error("stub ffmpeg build failed");
}

const stubEnv = (extra = {}) => ({
  RHUBARB: stubRhubarb,
  PATH: `${dirname(stubFfmpeg)}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
  ...extra,
});

beforeAll(() => {
  suiteRoot = mkdtempSync(join(tmpdir(), "cli-voice-lips-suite-"));
  compileStubs();
});

afterAll(() => {
  if (suiteRoot && existsSync(suiteRoot)) rmSync(suiteRoot, { recursive: true, force: true });
});

describe("voice:lips guards, preflight, and activity", () => {
  test("rejects invalid cached cues, symlink escapes, malformed/duplicate edit.takes, missing tools, and clears stale mouth.json for narrator-only", async () => {
    const film = makeFilm("guards-");
    writeEdit(film, { takes: [{ id: "01", by: "steve", start: 0, text: "Hello" }] });
    const audio = join(film, "voice/takes/01.wav");
    writeFileSync(audio, makeToneWav());
    writeFileSync(`${audio}.words.json`, JSON.stringify({ dur: 0.4, words: [{ w: "Hello", s: 0.05, e: 0.3 }] }));
    writeFileSync(`${audio}.mouth.json`, JSON.stringify({ cues: [[-10, "A"]] }));
    expect(mouthFaults(film).length).toBeGreaterThan(0);
    expect(runLips([], { cwd: film, env: { RHUBARB: join(film, "missing-rhubarb") } }).status).toBe(1);
    expect(existsSync(join(film, MOUTH_MAP))).toBe(false);

    const outside = mkdtempSync(join(suiteRoot, "outside-takes-"));
    writeFileSync(join(outside, "01.wav"), makeSilenceWav());
    const symFilm = makeFilm("sym-");
    writeEdit(symFilm, { takes: [{ id: "01", by: "steve", start: 0, text: "hi" }] });
    rmSync(join(symFilm, "voice/takes"), { recursive: true, force: true });
    symlinkSync(outside, join(symFilm, "voice/takes"), "junction");
    expect(runLips([], { cwd: symFilm, env: stubEnv() }).status).not.toBe(0);

    writeEdit(film, { takes: [{ id: "01", by: "steve", start: 0, text: "a" }, { id: "01", by: "steve", start: 1, text: "b" }] });
    expect(runLips([], { cwd: film, env: stubEnv() }).status).toBe(1);

    writeFileSync(join(film, MOUTH_MAP), JSON.stringify({ takes: [{ id: "old", at: 0, cues: [[0, "X"]] }] }));
    writeEdit(film, { takes: [{ id: "01", start: 0, text: "Narrator only" }] });
    expect(runLips([], { cwd: film, env: stubEnv() }).status).toBe(0);
    expect(JSON.parse(readFileSync(join(film, MOUTH_MAP), "utf8"))).toEqual({ takes: [] });

    writeEdit(film, { takes: [{ id: "01", start: 0, text: "Narr" }, { id: "02", by: "steve", start: 1, text: "Hello" }] });
    expect(runLips(["01"], { cwd: film, env: stubEnv() }).status).toBe(2);
    expect(runLips(["02"], { cwd: film, env: stubEnv() }).status).toBe(2);

    await withStudioServer(film, async (events) => {
      writeEdit(film, { takes: [{ id: "01", by: "steve", start: 0, text: "Hi" }] });
      const res = await new Promise((done) => {
        const c = spawn(process.execPath, [LIPS_CLI], { cwd: film, env: { ...process.env, ...stubEnv() } });
        c.on("close", (status) => done(status));
      });
      expect(res).toBe(0);
      expect(events.at(-1)?.level).toBe("ok");
    });
  });

  test("strips [audio] tags, uses pocketSphinx vs phonetic, re-runs by ID, repairs broken .mouth.json, resumes partials, and preserves audio clock", () => {
    const film = makeFilm("shape-");
    const logPath = join(film, "rhubarb-calls.jsonl");
    const ffLogPath = join(film, "ffmpeg-calls.jsonl");
    writeEdit(film, {
      takes: [
        { id: "01", by: "steve", start: 0.5, text: "[tense] Watch out [pause] behind you!" },
        { id: "02", by: "alex", language: "vi", start: 2.0, text: "[happy] Xin chào" },
      ],
      voice: { warp: [[0, 0], [5, 10]] },
    });
    writeFileSync(join(film, "voice/takes/01.wav"), makeSilenceWav());
    writeFileSync(join(film, "voice/takes/02.mp3"), Buffer.from("FAKE_MP3_OK"));
    writeFileSync(join(film, "src/edit.ts"), "export const EDIT = {};\n");

    const res = runLips([], { cwd: film, env: stubEnv({ STUB_RHUBARB_LOG: logPath, STUB_FFMPEG_LOG: ffLogPath }) });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("does not import src/timeline/mouth.json");
    const calls = readFileSync(logPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(calls.map((c) => [c.recognizer, c.dialog])).toEqual([
      ["pocketSphinx", "Watch out behind you!"],
      ["phonetic", "Xin chào"],
    ]);

    const mouth1 = join(film, "voice/takes/01.wav.mouth.json");
    writeFileSync(mouth1, "{broken");
    const future = new Date(statSync(join(film, "voice/takes/01.wav")).mtimeMs + 10000);
    utimesSync(mouth1, future, future);
    expect(runLips([], { cwd: film, env: stubEnv() }).status).toBe(0);
    expect(mouthFaults(film)).toEqual([]);

    expect(runLips(["01"], { cwd: film, env: stubEnv({ STUB_RHUBARB_EMPTY: "1" }) }).status).toBe(1);
    writeEdit(film, { takes: [{ id: "01", by: "steve", start: 1.0, text: "One" }, { id: "02", by: "steve", start: 2.5, text: "TwoFail" }], voice: { warp: [[0, 0], [5, 10]] } });
    writeFileSync(join(film, "voice/takes/02.wav"), makeSilenceWav());
    rmSync(mouth1, { force: true });
    expect(runLips([], { cwd: film, env: stubEnv({ STUB_RHUBARB_FAIL_MATCH: "TwoFail" }) }).status).toBe(1);
    expect(existsSync(mouth1)).toBe(true);
    expect(existsSync(join(film, "voice/takes/02.wav.mouth.json"))).toBe(false);

    const ffResume = join(film, "resume-ff.jsonl");
    expect(runLips([], { cwd: film, env: stubEnv({ STUB_FFMPEG_LOG: ffResume }) }).status).toBe(0);
    expect(readFileSync(ffResume, "utf8").trim().split("\n")).toHaveLength(1);
    const map = JSON.parse(readFileSync(join(film, MOUTH_MAP), "utf8"));
    const cues = mouthCues({ takes: [{ id: "01", by: "steve", start: 1.0 }], mouth: map }, "steve");
    expect(cues).toEqual(map.takes[0].cues.map(([at, shape]) => [1.0 + at, shape]));
  });
});

if (existsSync(REAL_RHUBARB) && Boolean(Bun.which("ffmpeg"))) {
  test("real Rhubarb binary shapes tone WAV end-to-end", () => {
    const film = makeFilm("real-");
    writeEdit(film, { takes: [{ id: "01", by: "steve", start: 1.25, text: "[happy] Hello there" }] });
    writeFileSync(join(film, "voice/takes/01.wav"), makeToneWav(0.5));
    expect(runLips([], { cwd: film }).status).toBe(0);
    expect(mouthFaults(film)).toEqual([]);
  });
}
