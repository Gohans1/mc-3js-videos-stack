import { afterEach, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sizeFaults } from "../../packages/live-studio/src/readable.mjs";
import { wordsCommand } from "../../packages/live-studio/src/voice-map.mjs";
import { parseAlignArgs } from "../voice/align.ts";
import { runAssemble } from "../voice/assemble.ts";
import { CAPTION_MAX_LINE_CHARS } from "../voice/cues.ts";
import { runGen } from "../voice/gen.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ALIGN_TS = join(ROOT, "scripts/voice/align.ts");
const ASSEMBLE_TS = join(ROOT, "scripts/voice/assemble.ts");
const WORDS_PY = join(ROOT, "scripts/voice/words.py");
const TIGHTEN_PY = join(ROOT, "scripts/voice/tighten.py");
const GEN_TS = join(ROOT, "scripts/voice/gen.ts");
const CUES_TS = join(ROOT, "scripts/voice/cues.ts");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";
const runAsync = (cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", rejectRun);
    child.on("close", (status) => resolveRun({ status, stdout, stderr }));
  });

const temps: string[] = [];
const makeTemp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const makeWav = (seconds = 0.6, rate = 16000, amp = 10000, spans?: [number, number][]) => {
  const n = Math.max(1, Math.round(seconds * rate));
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const on = !spans || spans.some(([a, b]) => t >= a && t < b);
    data.writeInt16LE(on ? Math.round(Math.sin(2 * Math.PI * 220 * t) * amp) : 0, i * 2);
  }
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

const makeAsrStub = () => {
  const pyDir = makeTemp("asr-fix-stub-");
  const traceFile = join(pyDir, "trace.jsonl");
  writeFileSync(
    join(pyDir, "torch.py"),
    `import contextlib, os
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
TRACE = os.environ.get("FAKE_TRACE_FILE", "")
def _log(ev):
    if TRACE:
        with open(TRACE, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(ev, ensure_ascii=False) + "\\n")
class _Inputs(dict):
    def to(self, device, dtype=None): return self
class _Generated:
    sequences = [[1]]
    alignment_logits = None
class AutoProcessor:
    @classmethod
    def from_pretrained(cls, model_id, **kwargs): return cls()
    def apply_transcription_request(self, audio, language):
        _log({"op": "transcribe", "language": language, "hf_home": os.environ.get("HF_HOME", "")})
        return _Inputs(attention_mask=None, audio_chunk_index=[(0, 0)])
    def decode(self, sequences, skip_special_tokens=True): return ["stub"]
    def align_word_timestamps(self, texts, logits, attention_mask, language, audio_chunk_index):
        return [{"text": "stub", "chunks": [{"text": "ok", "timestamp": (0.05, 0.35)}], "unaligned_words": [], "alignment_error": None}]
class AutoModelForSpeechSeq2Seq:
    device, dtype = "cpu", "float32"
    @classmethod
    def from_pretrained(cls, model_id, **kwargs): return cls()
    def eval(self): return self
    def generate(self, **kwargs): return _Generated()
`,
  );
  return {
    env: { PYTHONPATH: pyDir, FAKE_TRACE_FILE: traceFile, ASR_PYTHON: PYTHON, ASR_DEVICE: "cpu" },
    readTrace: () =>
      existsSync(traceFile)
        ? readFileSync(traceFile, "utf8")
            .split(/\r?\n/)
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [],
  };
};

test("FIX-51: voice:align parses --lang=<code>, rejects missing --lang value, and forwards --lang over ASR_LANGS in film mode", () => {
  expect(parseAlignArgs(["--lang=vi", "01"]).lang).toBe("vi");
  expect(() => parseAlignArgs(["--lang="])).toThrow(/needs a value/);
  expect(() => parseAlignArgs(["--lang"])).toThrow(/needs a value/);

  const film = makeTemp("align-lang-");
  mkdirSync(join(film, "src"), { recursive: true });
  mkdirSync(join(film, "voice/takes"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "export {};\n");
  writeFileSync(join(film, "src/edit.json"), JSON.stringify({ takes: [{ id: "01", text: "Hello", language: "en" }] }));
  const wav = join(film, "voice/takes/01.wav");
  writeFileSync(wav, makeWav());

  const stub = makeAsrStub();
  const missingVal = spawnSync("bun", [ALIGN_TS, "--lang="], { cwd: film, env: { ...process.env, ...stub.env }, encoding: "utf8" });
  expect(missingVal.status).toBe(2);

  const run = spawnSync("bun", [ALIGN_TS, "--lang=vi", "01"], { cwd: film, env: { ...process.env, ...stub.env }, encoding: "utf8" });
  expect(run.status).toBe(0);
  expect(stub.readTrace().map((e) => e.language)).toEqual(["vi"]);

  const pyDirect = spawnSync(PYTHON, [WORDS_PY, "--lang=fr", wav], {
    cwd: film,
    env: { ...process.env, ...stub.env, ASR_LANGS: JSON.stringify({ [wav]: "en" }) },
    encoding: "utf8",
  });
  expect(pyDirect.status).toBe(0);
  expect(stub.readTrace().at(-1)?.language).toBe("fr");
});

test("FIX-52: voice:gen --yes aborts before TTS spend on low GenVoice credit balance, closes prior jobs, and forwards ASR env", async () => {
  let ttsCalls = 0;
  const activities: Array<{ job?: { key?: string; end?: boolean }; level?: string }> = [];
  const srv = createServer(async (req, res) => {
    for await (const _c of req) {
    }
    if (req.url === "/v1/user") {
      res.writeHead(200).end(JSON.stringify({ credit_balance: 3 }));
      return;
    }
    if (req.url === "/api/activity") {
      res.writeHead(200).end("ok");
      return;
    }
    if (req.url?.includes("/text-to-speech/")) {
      ttsCalls++;
      res.writeHead(200, { "content-type": "application/json", "request-id": `r_${ttsCalls}` });
      res.end(JSON.stringify({ audio_base64: makeWav(0.2).toString("base64") }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const addr = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const gvFilm = makeTemp("gv-balance-");
    mkdirSync(join(gvFilm, "src"), { recursive: true });
    writeFileSync(join(gvFilm, "src/edit.json"), JSON.stringify({ takes: [{ id: "01", voice: "v1", text: "More than 3 chars." }] }));
    await expect(
      runGen({
        cwd: gvFilm,
        args: ["--yes"],
        env: { GENVOICE_API_KEY: "gv", GENVOICE_API_BASE: `${baseUrl}/v1` },
      }),
    ).rejects.toThrow(/balance \(3 credits\) is below/);
    expect(ttsCalls).toBe(0);

    const jobSrv = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c);
      if (req.url === "/api/activity") {
        activities.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        res.writeHead(200).end("ok");
        return;
      }
      if (req.url?.includes("/text-to-speech/")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ audio_base64: makeWav(0.2).toString("base64") }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((ok) => jobSrv.listen(0, "127.0.0.1", ok));
    const jobPort = (jobSrv.address() as { port: number }).port;
    try {
      const multiFilm = makeTemp("gen-jobs-");
      mkdirSync(join(multiFilm, "src"), { recursive: true });
      mkdirSync(join(multiFilm, "renders/live"), { recursive: true });
      writeFileSync(join(multiFilm, "src/scene.ts"), "export {};\n");
      writeFileSync(join(multiFilm, "renders/live/studio.json"), JSON.stringify({ port: jobPort }));
      writeFileSync(
        join(multiFilm, "src/edit.json"),
        JSON.stringify({
          takes: [
            { id: "01", voice: "v1", text: "First." },
            { id: "02", voice: "v1", text: "Xin chào." },
          ],
        }),
      );
      const stub = makeAsrStub();
      const cli = await runAsync("bun", [GEN_TS, "--yes"], multiFilm, {
        ...process.env,
        ...stub.env,
        ELEVENLABS_API_KEY: "el_test",
        ELEVENLABS_API_BASE: `http://127.0.0.1:${jobPort}/v1`,
      });
      expect(cli.status).toBe(0);
      const starts = activities.filter((a) => a.job && !a.job.end).length;
      const ends = activities.filter((a) => a.job?.end).length;
      expect(starts).toBe(2);
      expect(ends).toBe(2);
      expect(stub.readTrace().map((e) => e.language)).toEqual(["en", "vi"]);
    } finally {
      jobSrv.close();
    }
  } finally {
    srv.close();
  }
});

test("FIX-53: tighten.py avoids REACH overlap and writes UTF-8 .words.json atomically", () => {
  const dir = makeTemp("tighten-reach-");
  const wav = join(dir, "raw.wav");
  const out = join(dir, "tight.wav");
  writeFileSync(
    wav,
    makeWav(1.5, 48000, 16000, [
      [0.0, 0.45],
      [1.05, 1.5],
    ]),
  );
  writeFileSync(
    `${wav}.words.json`,
    JSON.stringify({
      dur: 1.5,
      words: [
        { w: "Chào", s: 0.0, e: 0.49 },
        { w: "bạn", s: 1.01, e: 1.49 },
      ],
    }),
  );

  const run = spawnSync(PYTHON, [TIGHTEN_PY, wav, out, "--keep", "0.05"], { cwd: dir, encoding: "utf8" });
  expect(run.status).toBe(0);
  const rawText = readFileSync(`${out}.words.json`, "utf8");
  expect(rawText).toContain("Chào");
  const parsed = JSON.parse(rawText);
  expect(parsed.words[0].e).toBeLessThanOrEqual(parsed.words[1].s);
  expect(parsed.words[1].e).toBeGreaterThan(parsed.words[1].s);
});

test("FIX-54: assemble.ts warns on pre-existing out-of-range beds bounds and honors --pad", async () => {
  const dir = makeTemp("assemble-pad-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice/takes"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "pad-test" }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.5, takes: [{ id: "01", text: "Hi" }] }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({
      narration: "narration",
      beds: [{ name: "bgm", from: -1, to: 4, gain: -12 }],
      sfx: [],
    }),
  );
  const takeWav = join(dir, "voice/takes/01.wav");
  writeFileSync(takeWav, makeWav(1.0, 44100));
  writeFileSync(`${takeWav}.words.json`, JSON.stringify({ dur: 1.0, words: [{ w: "Hi", s: 0.1, e: 0.6 }] }));

  const res = await runAssemble({ cwd: dir, args: ["--pad", "0"] });
  expect(res.lines).toHaveLength(1);
  const editAfter = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
  expect(editAfter.end).toBeCloseTo(0.8, 3);
});

test("FIX-55: wordsCommand and words.py prefer vault/tools/asr-venv and vault/tools/hf-cache", () => {
  const vault = makeTemp("vault-asr-");
  const venvDir = join(vault, "tools/asr-venv", process.platform === "win32" ? "Scripts" : "bin");
  const venvExe = join(venvDir, process.platform === "win32" ? "python.exe" : "python");
  mkdirSync(venvDir, { recursive: true });
  mkdirSync(join(vault, "tools/hf-cache"), { recursive: true });
  writeFileSync(venvExe, "");

  const prevAsr = process.env.ASR_PYTHON;
  const prevVault = process.env.MC_VAULT_ROOT;
  delete process.env.ASR_PYTHON;
  process.env.MC_VAULT_ROOT = vault;
  try {
    const [py] = wordsCommand(["a.wav"]);
    expect(py).toBe(venvExe);
  } finally {
    if (prevAsr === undefined) delete process.env.ASR_PYTHON;
    else process.env.ASR_PYTHON = prevAsr;
    if (prevVault === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = prevVault;
  }

  const stub = makeAsrStub();
  const bare = makeTemp("words-hf-");
  const wav = join(bare, "a.wav");
  writeFileSync(wav, makeWav());
  const run = spawnSync(PYTHON, [WORDS_PY, wav], {
    cwd: bare,
    env: { ...process.env, ...stub.env, MC_VAULT_ROOT: vault, HF_HOME: "", THREEJS_LAB: "" },
    encoding: "utf8",
  });
  expect(run.status).toBe(0);
  expect(stub.readTrace()[0].hf_home).toBe(join(vault, "tools", "hf-cache"));
});

test("FIX-56: voice:cues --text-from-heard wraps lines within 9:16 readability budget", () => {
  const dir = makeTemp("cues-wrap-");
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "voice"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "cues-wrap" }));
  writeFileSync(join(dir, "src/scene.ts"), "export {};\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 5 }));
  writeFileSync(join(dir, "src/timeline/timing.json"), "{}");
  writeFileSync(
    join(dir, "voice/mix.wav.words.json"),
    JSON.stringify({
      words: [
        { w: "Extraordinary", s: 0.1, e: 0.4 },
        { w: "international", s: 0.42, e: 0.8 },
        { w: "investigations", s: 0.82, e: 1.2 },
      ],
    }),
  );

  const res = spawnSync("bun", [CUES_TS, "--text-from-heard", "voice/mix.wav.words.json"], {
    cwd: dir,
    encoding: "utf8",
  });
  expect(res.status).toBe(0);
  const parsed = JSON.parse(res.stdout) as { items: Array<{ text: string; size?: number; preset?: string }> };
  expect(CAPTION_MAX_LINE_CHARS).toBeLessThanOrEqual(24);
  for (const item of parsed.items) {
    for (const line of item.text.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(CAPTION_MAX_LINE_CHARS);
    }
    expect(sizeFaults({ ...item, size: 75 }, "9:16")).toEqual([]);
  }
});

test("FIX-44: voice:align, voice:gen, and voice:assemble honor --film from repo root without leaking --film into args", () => {
  const film = makeTemp("voice-film-flag-");
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "voice/takes"), { recursive: true });
  writeFileSync(join(film, "package.json"), JSON.stringify({ name: "voice-film-flag" }));
  writeFileSync(join(film, "src/scene.ts"), "export {};\n");
  writeFileSync(
    join(film, "src/edit.json"),
    JSON.stringify({
      end: 1,
      takes: [
        { id: "01", voice: "v1", text: "Hello world." },
        { id: "02", voice: "v1", text: "Second line." },
      ],
    }),
  );
  writeFileSync(
    join(film, "src/timeline/audio.json"),
    JSON.stringify({ narration: "narration", beds: [], sfx: [] }),
  );
  const wav = join(film, "voice/takes/01.wav");
  writeFileSync(wav, makeWav(0.8, 44100));

  const cleanEnv = { ...process.env };
  delete cleanEnv.LIVE_PROJECT;

  const stub = makeAsrStub();
  const alignRes = spawnSync("bun", [ALIGN_TS, "--film", film, "--lang=vi", "01"], {
    cwd: ROOT,
    env: { ...cleanEnv, ...stub.env },
    encoding: "utf8",
  });
  expect(alignRes.status, alignRes.stderr).toBe(0);
  expect(existsSync(`${wav}.words.json`)).toBe(true);
  expect(stub.readTrace().map((e) => e.language)).toEqual(["vi"]);

  const genRes = spawnSync("bun", [GEN_TS, "--film", film, "--dry-run"], {
    cwd: ROOT,
    env: { ...cleanEnv, ELEVENLABS_API_KEY: "", GENVOICE_API_KEY: "" },
    encoding: "utf8",
  });
  expect(genRes.status, genRes.stderr).toBe(0);
  expect(genRes.stdout).toContain("would write voice/takes/02.mp3");
  expect(genRes.stdout).not.toContain("01.mp3");

  const genEqRes = spawnSync("bun", [GEN_TS, `--film=${film}`, "01", "--dry-run"], {
    cwd: ROOT,
    env: { ...cleanEnv, ELEVENLABS_API_KEY: "", GENVOICE_API_KEY: "" },
    encoding: "utf8",
  });
  expect(genEqRes.status, genEqRes.stderr).toBe(0);
  expect(genEqRes.stdout).toContain("would write voice/takes/01.mp3");

  const wav2 = join(film, "voice/takes/02.wav");
  writeFileSync(wav2, makeWav(0.6, 44100));
  writeFileSync(`${wav2}.words.json`, JSON.stringify({ dur: 0.6, words: [{ w: "Second", s: 0.05, e: 0.4 }] }));
  const asmRes = spawnSync("bun", [ASSEMBLE_TS, "--film", film, "--pad", "0"], {
    cwd: ROOT,
    env: cleanEnv,
    encoding: "utf8",
  });
  expect(asmRes.status, asmRes.stderr).toBe(0);
  expect(existsSync(join(film, "renders/live/voice_map.json"))).toBe(true);
});
