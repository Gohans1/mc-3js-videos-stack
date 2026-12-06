import { afterEach, describe, expect, test } from "bun:test";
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
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ALIGN_TS = join(ROOT, "scripts/voice/align.ts");
const WORDS_PY = join(ROOT, "scripts/voice/words.py");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps = [];
const makeTemp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop(), { recursive: true, force: true });
});

const makeWavBuffer = (seconds = 0.5, rate = 16000) => {
  const n = Math.max(0, Math.round(seconds * rate));
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 160 * i) / rate) * 10000), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
};

const makeFakePythonEnv = (mode = "normal") => {
  const pyDir = makeTemp("whisperx-stub-");
  const traceFile = join(pyDir, "trace.jsonl");
  writeFileSync(
    join(pyDir, "torch.py"),
    `import os
if os.environ.get("FAKE_FAIL_ON_IMPORT") == "1": raise RuntimeError("no torch")
def cuda_available(): return False
class _Cuda:
    @staticmethod
    def is_available(): return False
cuda = _Cuda()
`,
  );
  writeFileSync(
    join(pyDir, "whisperx.py"),
    `import json, os, wave, numpy as np
if os.environ.get("FAKE_FAIL_ON_IMPORT") == "1": raise RuntimeError("no whisperx")
TRACE = os.environ.get("FAKE_TRACE_FILE", "")
MODE = os.environ.get("FAKE_WHISPERX_MODE", "normal")
def _log(ev):
    if TRACE:
        with open(TRACE, "a", encoding="utf-8") as fh: fh.write(json.dumps(ev, ensure_ascii=False) + "\\n")
class _Model:
    def __init__(self, arch, device, compute_type=None, language=None): pass
    def transcribe(self, audio, batch_size=8, language=None):
        _log({"op": "transcribe", "language": language})
        if MODE == "fail_on_second":
            n = sum(1 for l in open(TRACE, encoding="utf-8") if l.strip() and json.loads(l).get("op") == "transcribe")
            if n >= 2: raise RuntimeError("simulated CUDA out of memory on take 2")
        if MODE == "silent": return {"segments": []}
        if MODE == "unicode": return {"segments": [{"start": 0.05, "end": 0.45, "text": "Xin chào “thế giới” — 100%"}]}
        return {"segments": [{"start": 0.05, "end": 0.45, "text": "hello world"}]}
def load_model(arch, device, compute_type=None, language=None):
    _log({"op": "load_model"})
    if MODE == "exit0_noop": os._exit(0)
    return _Model(arch, device, compute_type, language)
def load_align_model(language_code="en", device="cpu"):
    _log({"op": "load_align_model", "language_code": language_code})
    return {"lang": language_code}, {"lang": language_code}
def load_audio(path):
    _log({"op": "load_audio", "path": path})
    if MODE == "empty_audio": return np.array([], dtype=np.float32)
    if MODE == "nan_audio": return np.full(1600, np.nan, dtype=np.float32)
    with wave.open(path, "rb") as w: raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0 if raw else np.array([], dtype=np.float32)
def align(segments, align_model, meta, audio, device):
    _log({"op": "align", "lang": meta.get("lang")})
    if MODE == "silent": return {"segments": []}
    if MODE == "nan_words":
        return {"segments": [{"start": 0.05, "end": 0.45, "text": "In 2026 now", "words": [
            {"word": "In", "start": 0.05, "end": 0.14},
            {"word": "2026", "start": float("nan"), "end": None},
            {"word": "now", "start": 0.30, "end": 0.45},
        ]}]}
    if MODE == "backtrack_empty_words": return {"segments": [{"start": 0.1, "end": 0.4, "text": "2026 fast", "words": []}]}
    if MODE == "unicode":
        return {"segments": [{"start": 0.05, "end": 0.45, "text": "Xin chào “thế giới” — 100%", "words": [
            {"word": "Xin", "start": 0.05, "end": 0.14}, {"word": "chào", "start": 0.14, "end": 0.24},
            {"word": "“thế giới”", "start": 0.24, "end": 0.36}, {"word": "—", "start": 0.36, "end": 0.40}, {"word": "100%", "start": 0.40, "end": 0.45},
        ]}]}
    return {"segments": [{"start": 0.05, "end": 0.45, "text": "hello world", "words": [{"word": "hello", "start": 0.05, "end": 0.22}, {"word": "world", "start": 0.24, "end": 0.44}]}]}
`,
  );
  return {
    env: { PYTHONPATH: pyDir, FAKE_TRACE_FILE: traceFile, FAKE_WHISPERX_MODE: mode, WHISPERX_PYTHON: PYTHON, WHISPER_DEVICE: "cpu", WHISPER_COMPUTE_TYPE: "int8" },
    readTrace: () => (existsSync(traceFile) ? readFileSync(traceFile, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
};

const makeFilm = (takes = [], opts = {}) => {
  const film = makeTemp("film-align-");
  mkdirSync(join(film, "src"), { recursive: true });
  mkdirSync(join(film, "voice/takes"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "export const scene = {};\n");
  if (!opts.skipEditJson) writeFileSync(join(film, "src/edit.json"), JSON.stringify({ takes }));
  return film;
};

const runAlignCli = (cwd, args = [], extraEnv = {}) =>
  spawnSync(process.execPath, [ALIGN_TS, ...args], { cwd, env: { ...process.env, LIVE_PROJECT: cwd, ...extraEnv }, encoding: "utf8" });

const runWordsPy = (cwd, args = [], extraEnv = {}) =>
  spawnSync(PYTHON, [WORDS_PY, ...args], { cwd, env: { ...process.env, ...extraEnv }, encoding: "utf8" });

describe("voice:align preflight, confinement, and caching", () => {
  test("rejects bad edit docs, traversal take IDs, symlinked voice/takes or .words.json, unknown IDs, and bad WHISPERX_PYTHON", () => {
    const film = makeFilm([], { skipEditJson: true });
    writeFileSync(join(film, "src/edit.json"), "{ broken");
    expect(runAlignCli(film).status).toBe(1);
    writeFileSync(join(film, "src/edit.json"), JSON.stringify({ takes: [{ id: "../escape", text: "hi" }] }));
    expect(runAlignCli(film).stderr).toContain("Invalid take id");

    const outside = makeTemp("outside-");
    const symFilm = makeFilm([{ id: "01", text: "hi" }]);
    rmSync(join(symFilm, "voice/takes"), { recursive: true, force: true });
    symlinkSync(outside, join(symFilm, "voice/takes"), "junction");
    expect(runAlignCli(symFilm).status).toBe(1);

    const symWords = makeFilm([{ id: "01", text: "hi" }]);
    writeFileSync(join(symWords, "voice/takes/01.wav"), makeWavBuffer());
    symlinkSync(outside, join(symWords, "voice/takes/01.wav.words.json"), "junction");
    expect(runAlignCli(symWords).status).toBe(1);

    const stub = makeFakePythonEnv();
    expect(runAlignCli(symWords, ["99"], stub.env).status).toBe(2);
    expect(stub.readTrace()).toHaveLength(0);
    expect(runAlignCli(symWords, [], { WHISPERX_PYTHON: join(symWords, "missing.exe") }).status).toBe(1);
  });

  test("skips fresh alignments, re-aligns stale/corrupt/empty outputs, deduplicates IDs, and auto-detects Vietnamese", () => {
    const film = makeFilm([
      { id: "01", text: "Xin chào các bạn hôm nay", language: "vi" },
      { id: "02", text: "corrupt" },
      { id: "03", text: "fresh" },
    ]);
    const [a1, a2, a3] = ["01", "02", "03"].map((id) => join(film, `voice/takes/${id}.wav`));
    for (const a of [a1, a2, a3]) writeFileSync(a, makeWavBuffer());
    writeFileSync(`${a2}.words.json`, "{ broken");
    writeFileSync(`${a3}.words.json`, `\uFEFF${JSON.stringify({ text: "fresh", dur: 0.5, pitch_p10_p90_st: [0, 0], words: [{ w: "fresh", s: 0.1, e: 0.3 }] })}`, "utf8");
    utimesSync(`${a1}`, new Date("2025-06-01T00:00:00Z"), new Date("2025-06-01T00:00:00Z"));
    utimesSync(a3, new Date("2025-01-01T00:00:00Z"), new Date("2025-01-01T00:00:00Z"));
    utimesSync(`${a3}.words.json`, new Date("2025-01-02T00:00:00Z"), new Date("2025-01-02T00:00:00Z"));

    const stub = makeFakePythonEnv();
    const res = runAlignCli(film, [], { ...stub.env, WHISPERX_PYTHON: "python" });
    expect(res.status).toBe(0);
    const transcribes = stub.readTrace().filter((e) => e.op === "transcribe");
    expect(transcribes.map((e) => e.language)).toEqual(["vi", "en"]);
    expect(statSync(`${a2}.words.json`).mtimeMs).toBeGreaterThanOrEqual(statSync(a2).mtimeMs);
  });

  test("keeps partial progress on failure, resumes remaining takes, and logs studio job lifecycle", async () => {
    const film = makeFilm([{ id: "01", text: "first" }, { id: "02", text: "second" }]);
    const [a1, a2] = ["01", "02"].map((id) => join(film, `voice/takes/${id}.wav`));
    writeFileSync(a1, makeWavBuffer());
    writeFileSync(a2, makeWavBuffer());
    const events = [];
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (req.url === "/api/activity") events.push(JSON.parse(body));
        res.writeHead(200).end("ok");
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      mkdirSync(join(film, "renders/live"), { recursive: true });
      writeFileSync(join(film, "renders/live/studio.json"), JSON.stringify({ port: srv.address().port }));

      const res1 = runAlignCli(film, ["01", "01", "02"], makeFakePythonEnv("fail_on_second").env);
      expect(res1.status).toBe(1);
      expect(res1.stderr).toContain("still without timings: 02");
      expect(existsSync(`${a1}.words.json`)).toBe(true);

      const okStub = makeFakePythonEnv("normal");
      const res2 = runAlignCli(film, [], okStub.env);
      expect(res2.status).toBe(0);
      expect(okStub.readTrace().filter((e) => e.op === "load_audio")).toHaveLength(1);

      rmSync(`${a1}.words.json`, { force: true });
      events.length = 0;
      const failRes = await new Promise((done) => {
        const c = spawn(process.execPath, [ALIGN_TS], { cwd: film, env: { ...process.env, LIVE_PROJECT: film, ...makeFakePythonEnv("exit0_noop").env } });
        c.on("close", (status) => done(status));
      });
      expect(failRes).toBe(1);
      expect(events.at(-1)?.job).toEqual({ key: "voice:align", end: true });
      expect(events.at(-1)?.level).toBe("fail");
    } finally {
      srv.close();
    }
  });
});

describe("words.py direct CLI edge cases", () => {
  test("interpolates NaN words, falls back when backtrack is empty, rejects silent/empty audio, and handles UTF-8 under empty encoding env", () => {
    const bare = makeTemp("words-py-");
    expect(runWordsPy(bare, ["--bogus", "a.wav"], { ...makeFakePythonEnv().env, FAKE_FAIL_ON_IMPORT: "1" }).status).toBe(2);

    const wNan = join(bare, "nan.wav");
    writeFileSync(wNan, makeWavBuffer(0.6));
    expect(runWordsPy(bare, [wNan], makeFakePythonEnv("nan_words").env).status).toBe(0);
    const outNan = JSON.parse(readFileSync(`${wNan}.words.json`, "utf8"));
    expect(outNan.words[1].s).toBeGreaterThanOrEqual(outNan.words[0].e);

    const wBt = join(bare, "bt.wav");
    writeFileSync(wBt, makeWavBuffer(0.6));
    expect(runWordsPy(bare, [wBt], makeFakePythonEnv("backtrack_empty_words").env).status).toBe(0);
    expect(JSON.parse(readFileSync(`${wBt}.words.json`, "utf8")).words.map((x) => x.w)).toEqual(["2026", "fast"]);

    const wSil = join(bare, "silent.wav");
    writeFileSync(wSil, makeWavBuffer(0.5));
    expect(runWordsPy(bare, [wSil], makeFakePythonEnv("silent").env).status).toBe(1);
    expect(existsSync(`${wSil}.words.json`)).toBe(false);

    const wTiny = join(bare, "tiny.wav");
    writeFileSync(wTiny, makeWavBuffer(0.02));
    expect(runWordsPy(bare, ["--lang", "vi", wTiny], { ...makeFakePythonEnv("unicode").env, PYTHONIOENCODING: "", PYTHONUTF8: "" }).status).toBe(0);
    expect(JSON.parse(readFileSync(`${wTiny}.words.json`, "utf8")).text).toContain("Xin chào");
  });
});
