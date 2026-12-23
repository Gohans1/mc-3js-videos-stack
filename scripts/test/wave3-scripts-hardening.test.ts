import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

import { previewChildEnv, runAsset } from "../asset.mjs";
import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { checkModel } from "../real-asset/check.ts";

const ROOT = resolve(import.meta.dir, "../..");
const WORDS_PY = join(ROOT, "scripts/voice/words.py");
const FRAME_MJS = join(ROOT, "scripts/evals/load/frame.mjs");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const makeWav = (seconds = 0.4, rate = 16000): Buffer => {
  const n = Math.round(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 36 + 4);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 180 * i) / rate) * 8000), 44 + i * 2);
  return buf;
};

const writeSmiShim = (binDir: string, outputLines: string | null) => {
  mkdirSync(binDir, { recursive: true });
  const isWin = process.platform === "win32";
  const smiCmd = join(binDir, isWin ? "nvidia-smi.cmd" : "nvidia-smi");
  const lines = outputLines === null ? [] : outputLines.split("\n");
  writeFileSync(
    smiCmd,
    isWin
      ? outputLines === null ? "@echo off\r\nexit /b 1\r\n" : `@echo off\r\n${lines.map((l) => `echo ${l}`).join("\r\n")}\r\n`
      : outputLines === null ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\nprintf '%s\\n' ${lines.map((l) => `'${l}'`).join(" ")}\n`,
    isWin ? undefined : { mode: 0o755 },
  );
};

const setupWordsOomStub = (mode: "smi_low" | "oom_load" | "oom_infer") => {
  const dir = makeTemp("words-w3-");
  const binDir = join(dir, "bin");
  const traceFile = join(dir, "trace.jsonl");
  writeSmiShim(binDir, mode === "smi_low" ? "1031" : "4096");
  writeFileSync(
    join(dir, "torch.py"),
    `import contextlib, json, os, weakref
TRACE = os.environ["FAKE_TRACE"]
MODE = os.environ["FAKE_MODE"]
_live_ref = None
def _log(ev):
    with open(TRACE, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(ev) + "\\n")
float16, float32 = "float16", "float32"
class OutOfMemoryError(RuntimeError):
    pass
class FakeTensor:
    pass
def track_tensor(t):
    global _live_ref
    _live_ref = weakref.ref(t)
class _Cuda:
    @staticmethod
    def is_available():
        _log({"op": "cuda_is_available"})
        if MODE == "smi_low":
            raise AssertionError("torch.cuda.is_available() must not run when nvidia-smi reports low VRAM")
        return True
    @staticmethod
    def mem_get_info():
        _log({"op": "cuda_mem_get_info"})
        raise AssertionError("torch.cuda.mem_get_info() must not run when nvidia-smi succeeds")
    @staticmethod
    def empty_cache():
        alive = _live_ref is not None and _live_ref() is not None
        _log({"op": "empty_cache", "tensor_alive": alive})
cuda = _Cuda()
def set_num_threads(n):
    _log({"op": "set_num_threads", "n": n})
def inference_mode():
    return contextlib.nullcontext()
`,
  );
  writeFileSync(
    join(dir, "transformers.py"),
    `import json, os, torch
TRACE = os.environ["FAKE_TRACE"]
MODE = os.environ["FAKE_MODE"]
def _log(ev):
    with open(TRACE, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(ev) + "\\n")
class _Inputs(dict):
    def to(self, device, dtype=None):
        return self
class _Generated:
    sequences = [[1]]
    alignment_logits = None
class AutoProcessor:
    @classmethod
    def from_pretrained(cls, model_id, **kwargs):
        return cls()
    def apply_transcription_request(self, audio, language):
        return _Inputs(attention_mask=None, audio_chunk_index=[(0, 0)])
    def decode(self, sequences, skip_special_tokens=True):
        return ["ok"]
    def align_word_timestamps(self, texts, logits, attention_mask, language, audio_chunk_index):
        return [{"text": "ok", "chunks": [{"text": "ok", "timestamp": (0.05, 0.25)}], "unaligned_words": [], "alignment_error": None}]
class AutoModelForSpeechSeq2Seq:
    def __init__(self, device):
        self.device = device
        self.dtype = "float16" if device == "cuda" else "float32"
    @classmethod
    def from_pretrained(cls, model_id, **kwargs):
        dev = kwargs["device_map"]
        _log({"op": "load_model", "device": dev})
        if MODE == "oom_load" and dev == "cuda":
            leaked_cuda_tensor = torch.FakeTensor()
            torch.track_tensor(leaked_cuda_tensor)
            raise torch.OutOfMemoryError("CUDA out of memory loading")
        return cls(dev)
    def eval(self):
        return self
    def generate(self, **kwargs):
        _log({"op": "generate", "device": self.device})
        if MODE == "oom_infer" and self.device == "cuda":
            leaked_cuda_tensor = torch.FakeTensor()
            torch.track_tensor(leaked_cuda_tensor)
            raise torch.OutOfMemoryError("CUDA out of memory inferring")
        return _Generated()
`,
  );
  return {
    dir,
    env: {
      ...process.env,
      PATH: `${binDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
      PYTHONPATH: dir,
      FAKE_TRACE: traceFile,
      FAKE_MODE: mode,
      ASR_DEVICE: "",
    },
    readTrace: () =>
      readFileSync(traceFile, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
};

async function makeMinimalGlb(path: string) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buf);
  const norm = doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("NORMAL", norm);
  const scene = doc.createScene("Scene");
  doc.getRoot().setDefaultScene(scene);
  scene.addChild(doc.createNode("tri").setMesh(doc.createMesh("tri").addPrimitive(prim)));
  await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(path, doc);
}

describe("wave3 scripts hardening", () => {
  test("words.py parses nvidia-smi free VRAM without touching torch.cuda and drops OOM traceback tensors before empty_cache", () => {
    const parseRun = spawnSync(
      PYTHON,
      [
        "-c",
        `import importlib.util, json, sys
sys.path.insert(0, ${JSON.stringify(join(ROOT, "scripts/voice"))})
spec = importlib.util.spec_from_file_location("words_mod", ${JSON.stringify(WORDS_PY)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps([
  mod._parse_nvidia_smi_free_mb("1031\\n"),
  mod._parse_nvidia_smi_free_mb("410.5\\n2048\\n"),
  mod._parse_nvidia_smi_free_mb("N/A\\n[Not Supported]\\n"),
]))`,
      ],
      { encoding: "utf8" },
    );
    expect(parseRun.status).toBe(0);
    expect(JSON.parse(parseRun.stdout.trim())).toEqual([1031, 2048, null]);

    const smiLow = setupWordsOomStub("smi_low");
    const wav = join(smiLow.dir, "a.wav");
    writeFileSync(wav, makeWav());
    const rLow = spawnSync(PYTHON, [WORDS_PY, wav], { env: smiLow.env, encoding: "utf8" });
    expect(rLow.status).toBe(0);
    expect(rLow.stderr).toContain("1031 MiB < 1500 MiB");
    const lowOps = smiLow.readTrace().map((e) => e.op);
    expect(lowOps).not.toContain("cuda_is_available");
    expect(lowOps).not.toContain("cuda_mem_get_info");

    for (const mode of ["oom_load", "oom_infer"] as const) {
      const stub = setupWordsOomStub(mode);
      const audio = join(stub.dir, "b.wav");
      writeFileSync(audio, makeWav());
      const res = spawnSync(PYTHON, [WORDS_PY, audio], { env: stub.env, encoding: "utf8" });
      expect(res.status, res.stderr).toBe(0);
      const emptyEvents = stub.readTrace().filter((e) => e.op === "empty_cache");
      expect(emptyEvents.length).toBeGreaterThanOrEqual(1);
      expect(emptyEvents[0]?.tensor_alive).toBe(false);
    }
  }, 30_000);

  test("asset.mjs preview defaults LIVE_CHROME_SWIFTSHADER=1 and honors explicit override", async () => {
    expect(previewChildEnv({ FOO: "bar", LIVE_PROJECT: "/tmp/p" })).toEqual({
      FOO: "bar",
      LIVE_CHROME_SWIFTSHADER: "1",
    });
    expect(previewChildEnv({ LIVE_CHROME_SWIFTSHADER: "0" })).toEqual({
      LIVE_CHROME_SWIFTSHADER: "0",
    });

    const film = makeTemp("asset-preview-env-");
    mkdirSync(join(film, "src"), { recursive: true });
    mkdirSync(join(film, "assets/public/mc"), { recursive: true });
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));
    writeFileSync(join(film, "src/scene.ts"), "export const scene = {};\n");
    writeFileSync(join(film, "assets/public/mc/client_assets.zip"), "PK\x05\x06" + "\x00".repeat(18));

    const prevSwift = process.env.LIVE_CHROME_SWIFTSHADER;
    const prevLog = console.log;
    const capturedEnvs: (string | undefined)[] = [];
    const spawnPreview = (_cmd: string, _args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
      capturedEnvs.push(opts.env?.LIVE_CHROME_SWIFTSHADER);
      return {
        status: 0,
        stdout: `ASSET_PREVIEW_JSON:${JSON.stringify({ ok: true, out: "renders/asset_preview.jpg", count: 0 })}\n`,
        stderr: "",
      };
    };
    console.log = () => undefined;
    try {
      delete process.env.LIVE_CHROME_SWIFTSHADER;
      await runAsset(["preview", "block:minecraft:stone", "--film", film], undefined, {
        spawnPreview,
      });
      process.env.LIVE_CHROME_SWIFTSHADER = "0";
      await runAsset(["preview", "block:minecraft:stone", "--film", film], undefined, {
        spawnPreview,
      });
    } finally {
      console.log = prevLog;
      if (prevSwift === undefined) delete process.env.LIVE_CHROME_SWIFTSHADER;
      else process.env.LIVE_CHROME_SWIFTSHADER = prevSwift;
    }
    expect(capturedEnvs).toEqual(["1", "0"]);
  });

  test("check.ts closes server on WebView constructor throw, times out stalled render, and cleans up on SIGINT", async () => {
    const dir = makeTemp("check-hardening-");
    const glb = join(dir, "tri.glb");
    await makeMinimalGlb(glb);

    let stops = 0;
    let closes = 0;
    let mode: "throw-ctor" | "hang-nav" | "sigint" = "throw-ctor";

    const keepTestAlive = () => undefined;
    process.on("SIGINT", keepTestAlive);

    const fakeBun = {
      serve: (opts: { port: number; fetch: (req: Request) => Response }) => {
        const srv = Bun.serve(opts);
        return {
          url: srv.url,
          stop: (closeActive?: boolean) => {
            stops++;
            srv.stop(closeActive);
          },
        };
      },
      WebView: class {
        constructor() {
          if (mode === "throw-ctor") throw new Error("webview launch failed");
        }
        navigate() {
          if (mode === "sigint") {
            process.emit("SIGINT", "SIGINT");
            return new Promise<void>(() => undefined);
          }
          return new Promise<void>(() => undefined);
        }
        evaluate() {
          return new Promise<unknown>(() => undefined);
        }
        close() {
          closes++;
        }
      },
    };

    try {
      await expect(checkModel(glb, { bun: fakeBun })).rejects.toThrow("webview launch failed");
      expect(stops).toBe(1);

      mode = "hang-nav";
      await expect(checkModel(glb, { timeoutMs: 25, bun: fakeBun })).rejects.toThrow("check render timed out");
      expect(closes).toBe(1);
      expect(stops).toBe(2);

      mode = "sigint";
      const beforeCount = process.listenerCount("SIGINT");
      await expect(checkModel(glb, { timeoutMs: 30, bun: fakeBun })).rejects.toThrow("check render timed out");
      expect(closes).toBeGreaterThanOrEqual(2);
      expect(stops).toBe(3);
      expect(process.listenerCount("SIGINT")).toBe(beforeCount);
    } finally {
      process.off("SIGINT", keepTestAlive);
    }
  });

  test("browser.ts closes launched Chrome on post-launch failure via Browser.close or killTreeImpl", async () => {
    const dir = makeTemp("browser-cleanup-");
    const fakeChrome = join(dir, "fake-chrome.exe");
    writeFileSync(fakeChrome, "");

    let up = false;
    let browserClosed = false;
    let fakeServer: ReturnType<typeof Bun.serve> | null = null;
    fakeServer = Bun.serve({
      port: 0,
      fetch(req, srv) {
        const path = new URL(req.url).pathname;
        if (path === "/json/version") {
          if (!up) return new Response("starting", { status: 503 });
          return Response.json({
            webSocketDebuggerUrl: `ws://127.0.0.1:${fakeServer!.port}/devtools/browser/1`,
          });
        }
        if (path === "/json/new") {
          return new Response("boom", { status: 500 });
        }
        if (path.startsWith("/devtools/browser/") && srv.upgrade(req)) return;
        return new Response("not found", { status: 404 });
      },
      websocket: {
        message(ws, raw) {
          const msg = JSON.parse(String(raw)) as { id: number; method: string };
          if (msg.method === "Browser.close") browserClosed = true;
          ws.send(JSON.stringify({ id: msg.id, result: {} }));
        },
      },
    });

    const port = fakeServer.port;
    const makeFakeChild = (pid: number) => {
      const child = new EventEmitter() as unknown as ReturnType<typeof spawn> & {
        exitCode: number | null;
      };
      child.pid = pid;
      child.exitCode = null;
      child.unref = () => child;
      child.kill = () => true;
      return child;
    };

    try {
      await expect(
        openLoggedInTab("https://example.test", {
          chrome: fakeChrome,
          port,
          spawnImpl: (() => {
            up = true;
            return makeFakeChild(9001);
          }) as unknown as typeof spawn,
          upPollAttempts: 2,
          pollIntervalMs: 1,
        }),
      ).rejects.toThrow("Chrome failed to open tab");
      expect(up).toBe(true);
      expect(browserClosed).toBe(true);
    } finally {
      fakeServer.stop(true);
    }

    const deadPort = port;
    const killedPids: number[] = [];
    await expect(
      openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: deadPort,
        spawnImpl: (() => makeFakeChild(9002)) as unknown as typeof spawn,
        killTreeImpl: (pid) => {
          killedPids.push(pid);
        },
        upPollAttempts: 1,
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(BrowserBlocked);
    expect(killedPids).toEqual([9002]);
  });

  test("frame.mjs handles SIGTERM by closing view, stopping server, and releasing gpu.lock in order", () => {
    const dir = makeTemp("frame-sigterm-");
    const film = join(dir, "film");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));
    writeFileSync(join(film, "src/edit.ts"), "export const EDIT = {};\n");
    writeFileSync(join(film, "src/scene.ts"), "export function buildScene() { return () => undefined; }\n");
    const lockPath = join(dir, "gpu.lock");
    const tracePath = join(dir, "order.json");
    const preload = join(dir, "preload.ts");
    writeFileSync(
      preload,
      `import { existsSync, writeFileSync } from "node:fs";
const events: { step: string; lockExists: boolean }[] = [];
const lockPath = ${JSON.stringify(lockPath)};
const tracePath = ${JSON.stringify(tracePath)};
const origServe = Bun.serve;
(globalThis as Record<string, unknown>).__frameServe = (opts: Parameters<typeof Bun.serve>[0]) => {
  const s = origServe(opts);
  return {
    ...s,
    url: s.url,
    stop: (closeActive?: boolean) => {
      events.push({ step: "server.stop", lockExists: existsSync(lockPath) });
      writeFileSync(tracePath, JSON.stringify(events));
      return s.stop(closeActive);
    },
  };
};
(globalThis as Record<string, unknown>).__frameWebView = class {
  navigate() {
    process.emit("SIGTERM", "SIGTERM");
    return new Promise<void>(() => undefined);
  }
  evaluate() {
    return new Promise<unknown>(() => undefined);
  }
  close() {
    events.push({ step: "view.close", lockExists: existsSync(lockPath) });
    writeFileSync(tracePath, JSON.stringify(events));
  }
};`,
    );

    const run = spawnSync(process.execPath, ["--preload", preload, FRAME_MJS, "--film", film], {
      env: { ...process.env, LIVE_GPU_LOCK: lockPath },
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(run.status).toBe(143);
    expect(existsSync(lockPath)).toBe(false);
    expect(JSON.parse(readFileSync(tracePath, "utf8"))).toEqual([
      { step: "view.close", lockExists: true },
      { step: "server.stop", lockExists: true },
    ]);
  }, 30_000);
});
