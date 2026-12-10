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
  for (let i = 0; i < n; i++)
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 160 * i) / rate) * 10000), i * 2);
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
  const pyDir = makeTemp("asr-stub-");
  const traceFile = join(pyDir, "trace.jsonl");
  writeFileSync(
    join(pyDir, "torch.py"),
    `import contextlib, os
if os.environ.get("FAKE_FAIL_ON_IMPORT") == "1": raise RuntimeError("no torch")
float16, float32 = "float16", "float32"
class _Cuda:
    @staticmethod
    def is_available(): return False
cuda = _Cuda()
def inference_mode(): return contextlib.nullcontext()
`,
  );
  writeFileSync(
    join(pyDir, "transformers.py"),
    `import json, os
if os.environ.get("FAKE_FAIL_ON_IMPORT") == "1": raise RuntimeError("no transformers")
TRACE = os.environ.get("FAKE_TRACE_FILE", "")
MODE = os.environ.get("FAKE_ASR_MODE", "normal")
def _log(ev):
    if TRACE:
        with open(TRACE, "a", encoding="utf-8") as fh: fh.write(json.dumps(ev, ensure_ascii=False) + "\\n")
class _Inputs(dict):
    def to(self, device, dtype=None): return self
class _Generated:
    sequences = [[1]]
    alignment_logits = None
CHUNKS = {
    "normal": [{"text": "hello", "timestamp": (0.05, 0.22)}, {"text": "world.", "timestamp": (0.24, 0.44)}],
    "silent": [],
    "unicode": [{"text": "Xin", "timestamp": (0.05, 0.14)}, {"text": "chào", "timestamp": (0.14, 0.24)}, {"text": "“thế", "timestamp": (0.24, 0.30)}, {"text": "giới”", "timestamp": (0.30, 0.36)}, {"text": "100%", "timestamp": (0.40, 0.45)}],
}
class AutoProcessor:
    @classmethod
    def from_pretrained(cls, model_id, **kwargs): return cls()
    def apply_transcription_request(self, audio, language):
        _log({"op": "transcribe", "language": language, "samples": len(audio)})
        if MODE == "fail_on_second":
            n = sum(1 for l in open(TRACE, encoding="utf-8") if l.strip() and json.loads(l).get("op") == "transcribe")
            if n >= 2: raise RuntimeError("simulated CUDA out of memory on take 2")
        return _Inputs(attention_mask=None, audio_chunk_index=[(0, 0)])
    def decode(self, sequences, skip_special_tokens=True): return ["stub"]
    def align_word_timestamps(self, texts, logits, attention_mask, language, audio_chunk_index):
        if MODE == "unaligned":
            return [{"text": "stub", "chunks": CHUNKS["normal"], "unaligned_words": [{"text": "again", "index": 2}], "alignment_error": "chunk 1 has too few frames for its labels"}]
        return [{"text": "stub", "chunks": CHUNKS.get(MODE, CHUNKS["normal"]), "unaligned_words": [], "alignment_error": None}]
class AutoModelForSpeechSeq2Seq:
    device, dtype = "cpu", "float32"
    @classmethod
    def from_pretrained(cls, model_id, **kwargs):
        _log({"op": "load_model"})
        if MODE == "exit0_noop": os._exit(0)
        return cls()
    def eval(self): return self
    def generate(self, **kwargs): return _Generated()
`,
  );
  return {
    env: {
      PYTHONPATH: pyDir,
      FAKE_TRACE_FILE: traceFile,
      FAKE_ASR_MODE: mode,
      ASR_PYTHON: PYTHON,
      ASR_DEVICE: "cpu",
    },
    readTrace: () =>
      existsSync(traceFile)
        ? readFileSync(traceFile, "utf8")
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [],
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
  spawnSync(process.execPath, [ALIGN_TS, ...args], {
    cwd,
    env: { ...process.env, LIVE_PROJECT: cwd, ...extraEnv },
    encoding: "utf8",
  });

const runWordsPy = (cwd, args = [], extraEnv = {}) =>
  spawnSync(PYTHON, [WORDS_PY, ...args], {
    cwd,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
  });

describe("voice:align preflight, confinement, and caching", () => {
  test("rejects bad edit docs, traversal take IDs, symlinked voice/takes or .words.json, unknown IDs, and bad ASR_PYTHON", () => {
    const film = makeFilm([], { skipEditJson: true });
    writeFileSync(join(film, "src/edit.json"), "{ broken");
    expect(runAlignCli(film).status).toBe(1);
    writeFileSync(
      join(film, "src/edit.json"),
      JSON.stringify({ takes: [{ id: "../escape", text: "hi" }] }),
    );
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
    expect(runAlignCli(symWords, [], { ASR_PYTHON: join(symWords, "missing.exe") }).status).toBe(1);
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
    writeFileSync(
      `${a3}.words.json`,
      `\uFEFF${JSON.stringify({ text: "fresh", dur: 0.5, pitch_p10_p90_st: [0, 0], words: [{ w: "fresh", s: 0.1, e: 0.3 }] })}`,
      "utf8",
    );
    utimesSync(`${a1}`, new Date("2025-06-01T00:00:00Z"), new Date("2025-06-01T00:00:00Z"));
    utimesSync(a3, new Date("2025-01-01T00:00:00Z"), new Date("2025-01-01T00:00:00Z"));
    utimesSync(
      `${a3}.words.json`,
      new Date("2025-01-02T00:00:00Z"),
      new Date("2025-01-02T00:00:00Z"),
    );

    const stub = makeFakePythonEnv();
    const res = runAlignCli(film, [], { ...stub.env, ASR_PYTHON: "python" });
    expect(res.status).toBe(0);
    const transcribes = stub.readTrace().filter((e) => e.op === "transcribe");
    expect(transcribes.map((e) => e.language)).toEqual(["vi", "en"]);
    expect(statSync(`${a2}.words.json`).mtimeMs).toBeGreaterThanOrEqual(statSync(a2).mtimeMs);
  });

  test("keeps partial progress on failure, resumes remaining takes, and logs studio job lifecycle", async () => {
    const film = makeFilm([
      { id: "01", text: "first" },
      { id: "02", text: "second" },
    ]);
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
      writeFileSync(
        join(film, "renders/live/studio.json"),
        JSON.stringify({ port: srv.address().port }),
      );

      const res1 = runAlignCli(film, ["01", "01", "02"], makeFakePythonEnv("fail_on_second").env);
      expect(res1.status).toBe(1);
      expect(res1.stderr).toContain("still without timings: 02");
      expect(existsSync(`${a1}.words.json`)).toBe(true);

      const okStub = makeFakePythonEnv("normal");
      const res2 = runAlignCli(film, [], okStub.env);
      expect(res2.status).toBe(0);
      expect(okStub.readTrace().filter((e) => e.op === "transcribe")).toHaveLength(1);

      rmSync(`${a1}.words.json`, { force: true });
      events.length = 0;
      const failRes = await new Promise((done) => {
        const c = spawn(process.execPath, [ALIGN_TS], {
          cwd: film,
          env: { ...process.env, LIVE_PROJECT: film, ...makeFakePythonEnv("exit0_noop").env },
        });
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
  test("rejects a bad option before loading torch", () => {
    const bare = makeTemp("words-py-");
    expect(
      runWordsPy(bare, ["--bogus", "a.wav"], {
        ...makeFakePythonEnv().env,
        FAKE_FAIL_ON_IMPORT: "1",
      }).status,
    ).toBe(2);
  });

  test("rejects a --lang the model cannot hear before loading torch, naming the languages it can", () => {
    const bare = makeTemp("words-py-");
    const res = runWordsPy(bare, ["--lang", "ru", "a.wav"], {
      ...makeFakePythonEnv().env,
      FAKE_FAIL_ON_IMPORT: "1",
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/ar de el en .* vi zh/);
  });

  test("fails only the take whose edit.json language the model cannot hear, before transcribing it", () => {
    const bare = makeTemp("words-py-");
    const ru = join(bare, "ru.wav");
    const en = join(bare, "en.wav");
    writeFileSync(ru, makeWavBuffer(0.6));
    writeFileSync(en, makeWavBuffer(0.6));
    const stub = makeFakePythonEnv();
    const res = runWordsPy(bare, [ru, en], {
      ...stub.env,
      ASR_LANGS: JSON.stringify({ [ru]: "ru", [en]: "en" }),
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("ru.wav");
    expect(existsSync(`${ru}.words.json`)).toBe(false);
    expect(existsSync(`${en}.words.json`)).toBe(true);
    expect(
      stub
        .readTrace()
        .filter((e) => e.op === "transcribe")
        .map((e) => e.language),
    ).toEqual(["en"]);
  });

  test("writes words, joined text, duration and pitch spread from the decoded 16 kHz audio", () => {
    const bare = makeTemp("words-py-");
    const wav = join(bare, "take.wav");
    writeFileSync(wav, makeWavBuffer(0.6, 44100));
    const stub = makeFakePythonEnv();
    expect(runWordsPy(bare, [wav], stub.env).status).toBe(0);
    const out = JSON.parse(readFileSync(`${wav}.words.json`, "utf8"));
    expect(out.words).toEqual([
      { w: "hello", s: 0.05, e: 0.22 },
      { w: "world.", s: 0.24, e: 0.44 },
    ]);
    expect(out.text).toBe("hello world.");
    expect(out.dur).toBe(0.6);
    expect(out.pitch_p10_p90_st).toHaveLength(2);
    expect(stub.readTrace().find((e) => e.op === "transcribe").samples).toBe(9600);
  });

  test("fails a silent take without writing timings", () => {
    const bare = makeTemp("words-py-");
    const wav = join(bare, "silent.wav");
    writeFileSync(wav, makeWavBuffer(0.5));
    expect(runWordsPy(bare, [wav], makeFakePythonEnv("silent").env).status).toBe(1);
    expect(existsSync(`${wav}.words.json`)).toBe(false);
  });

  test("fails a take with words the aligner could not time, naming why, without writing timings", () => {
    const bare = makeTemp("words-py-");
    const wav = join(bare, "take.wav");
    writeFileSync(wav, makeWavBuffer(0.6));
    const res = runWordsPy(bare, [wav], makeFakePythonEnv("unaligned").env);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("too few frames");
    expect(existsSync(`${wav}.words.json`)).toBe(false);
  });

  test("fails an audio file with no samples without writing timings", () => {
    const bare = makeTemp("words-py-");
    const wav = join(bare, "empty.wav");
    writeFileSync(wav, makeWavBuffer(0));
    const res = runWordsPy(bare, [wav], makeFakePythonEnv().env);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("empty");
    expect(existsSync(`${wav}.words.json`)).toBe(false);
  });

  test("keeps UTF-8 words when the console encoding env is empty", () => {
    const bare = makeTemp("words-py-");
    const wav = join(bare, "tiny.wav");
    writeFileSync(wav, makeWavBuffer(0.5));
    expect(
      runWordsPy(bare, ["--lang", "vi", wav], {
        ...makeFakePythonEnv("unicode").env,
        PYTHONIOENCODING: "",
        PYTHONUTF8: "",
      }).status,
    ).toBe(0);
    expect(JSON.parse(readFileSync(`${wav}.words.json`, "utf8")).text).toContain("Xin chào");
  });
});

describe("voice:align on a file the creator handed over", () => {
  test("a path outside voice/takes gets its word timings beside it, and a missing path is refused before the model loads", () => {
    const film = makeFilm([]);
    mkdirSync(join(film, "inbox"));
    const handed = join(film, "inbox/handed.wav");
    writeFileSync(handed, makeWavBuffer());

    const stub = makeFakePythonEnv();
    const run = runAlignCli(film, ["inbox/handed.wav", "--lang", "en"], stub.env);

    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(`${handed}.words.json`, "utf8")).words.map((w) => w.w)).toEqual([
      "hello",
      "world.",
    ]);
    expect(run.stdout).toContain("voice:tighten");

    const missing = makeFakePythonEnv();
    const refused = runAlignCli(film, ["inbox/nope.wav"], missing.env);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("inbox/nope.wav");
    expect(missing.readTrace()).toHaveLength(0);
  });
});
