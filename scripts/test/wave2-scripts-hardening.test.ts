import { afterEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

import { evaluateLightingSequence, measureLightingFrame } from "../../packages/live-studio/checks/lighting-qc.ts";
import { checkModel, startCheckServer } from "../real-asset/check.ts";
import { encodeKtx2Fallback } from "../real-asset/compress.ts";
import { auditLightingTarget } from "../review/lighting.ts";
import { extractReferenceFrames } from "../review/qc.ts";
import { runAsrWords } from "../voice/words-runner.ts";

const ROOT = resolve(import.meta.dir, "../..");
const WORDS_PY = join(ROOT, "scripts/voice/words.py");
const MIX_PY = join(ROOT, "scripts/sound/mix.py");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const makeWav = (seconds = 0.5, rate = 16000, channels = 1): Buffer => {
  const n = Math.round(seconds * rate);
  const blockAlign = channels * 2;
  const data = Buffer.alloc(n * blockAlign);
  for (let i = 0; i < n; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 160 * i) / rate) * 10000);
    for (let c = 0; c < channels; c++) data.writeInt16LE(sample, i * blockAlign + c * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * blockAlign, 28);
  h.writeUInt16LE(blockAlign, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
};

const makeCudaFallbackStub = (mode: string) => {
  const pyDir = makeTemp("cuda-stub-");
  const binDir = join(pyDir, "bin");
  mkdirSync(binDir, { recursive: true });
  const isWin = process.platform === "win32";
  const smiBody = isWin
    ? mode === "low_vram" ? "@echo off\r\nexit /b 1\r\n" : "@echo off\r\necho 4096\r\n"
    : mode === "low_vram" ? "#!/bin/sh\nexit 1\n" : "#!/bin/sh\necho 4096\n";
  writeFileSync(join(binDir, isWin ? "nvidia-smi.cmd" : "nvidia-smi"), smiBody, isWin ? undefined : { mode: 0o755 });
  const traceFile = join(pyDir, "trace.jsonl");
  writeFileSync(
    join(pyDir, "torch.py"),
    `import contextlib, json, os
TRACE = os.environ["FAKE_TRACE"]
MODE = os.environ["FAKE_MODE"]
def _log(ev):
    with open(TRACE, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(ev) + "\\n")
float16, float32 = "float16", "float32"
class OutOfMemoryError(RuntimeError):
    pass
class _Cuda:
    @staticmethod
    def is_available():
        return True
    @staticmethod
    def mem_get_info():
        free_mb = 900 if MODE == "low_vram" else 4096
        return (free_mb * 1024 * 1024, 6144 * 1024 * 1024)
    @staticmethod
    def empty_cache():
        _log({"op": "empty_cache"})
cuda = _Cuda()
def set_num_threads(n):
    _log({"op": "set_num_threads", "n": n})
def inference_mode():
    return contextlib.nullcontext()
`,
  );
  writeFileSync(
    join(pyDir, "transformers.py"),
    `import json, os, torch
TRACE = os.environ["FAKE_TRACE"]
MODE = os.environ["FAKE_MODE"]
def _log(ev):
    with open(TRACE, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(ev) + "\\n")
class _Inputs(dict):
    def to(self, device, dtype=None):
        _log({"op": "to", "device": device, "dtype": dtype})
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
        _log({"op": "load_model", "device": dev, "dtype": kwargs["dtype"]})
        if MODE == "oom_load" and dev == "cuda":
            raise torch.OutOfMemoryError("CUDA out of memory during load")
        return cls(dev)
    def eval(self):
        return self
    def generate(self, **kwargs):
        _log({"op": "generate", "device": self.device})
        if MODE == "oom_infer" and self.device == "cuda":
            raise torch.OutOfMemoryError("CUDA out of memory during generate")
        return _Generated()
`,
  );
  return {
    env: {
      ...process.env,
      PATH: `${binDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
      PYTHONPATH: pyDir,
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

describe("wave2 scripts hardening", () => {
  test("real-asset check server serves /__basis/* JS and WASM and blocks traversal", async () => {
    const dir = makeTemp("basis-srv-");
    const server = await startCheckServer(dir);
    try {
      const jsRes = await fetch(new URL("/__basis/basis_transcoder.js", server.url));
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get("content-type")).toContain("text/javascript");
      expect((await jsRes.text()).length).toBeGreaterThan(100);

      const wasmRes = await fetch(new URL("/__basis/basis_transcoder.wasm", server.url));
      expect(wasmRes.status).toBe(200);
      expect(wasmRes.headers.get("content-type")).toBe("application/wasm");
      const wasmBytes = new Uint8Array(await wasmRes.arrayBuffer());
      expect(Array.from(wasmBytes.slice(0, 4))).toEqual([0x00, 0x61, 0x73, 0x6d]);

      const travRes = await fetch(new URL("/__basis/../package.json", server.url));
      expect(travRes.status).toBe(404);
    } finally {
      server.stop(true);
    }

    await MeshoptDecoder.ready;
    const doc = new Document();
    doc.createExtension(KHRTextureBasisu).setRequired(true);
    const buf = doc.createBuffer();
    const pos = doc.createAccessor().setType("VEC3").setArray(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 1, -0.5])).setBuffer(buf);
    const norm = doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0])).setBuffer(buf);
    const uv = doc.createAccessor().setType("VEC2").setArray(new Float32Array([0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 0.5, 1])).setBuffer(buf);
    const ktxBytes = await encodeKtx2Fallback(new Uint8Array(16 * 16 * 4).fill(180), 16, 16, true);
    expect(ktxBytes).not.toBeNull();
    const tex = doc.createTexture("albedo").setImage(ktxBytes!).setMimeType("image/ktx2");
    const mat = doc.createMaterial("mat").setBaseColorTexture(tex);
    const scene = doc.createScene("Scene");
    doc.getRoot().setDefaultScene(scene);
    scene.addChild(doc.createNode("tri").setMesh(doc.createMesh("tri").addPrimitive(doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("NORMAL", norm).setAttribute("TEXCOORD_0", uv).setMaterial(mat))));
    const glbPath = join(dir, "ktx2-prop.glb");
    const sheetPath = join(dir, "ktx2-sheet.jpg");
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder }).write(glbPath, doc);
    const checked = await checkModel(glbPath, { out: sheetPath });
    expect(checked.warnings).toEqual([]);
    expect(checked.ok).toBe(true);
    expect(existsSync(sheetPath)).toBe(true);
  }, 30_000);

  test("words.py falls back to CPU on low VRAM and CUDA OOM, caps CPU threads, and clears CUDA cache", () => {
    const dir = makeTemp("words-cuda-");
    const wav = join(dir, "a.wav");
    writeFileSync(wav, makeWav());

    const low = makeCudaFallbackStub("low_vram");
    const rLow = spawnSync(PYTHON, [WORDS_PY, wav], { env: low.env, encoding: "utf8" });
    expect(rLow.status).toBe(0);
    expect(rLow.stderr).toContain("falling back to CPU");
    const lowTrace = low.readTrace();
    expect(lowTrace.some((e) => e.op === "set_num_threads" && Number(e.n) <= 4)).toBe(true);
    expect(lowTrace.find((e) => e.op === "load_model")?.device).toBe("cpu");

    const oomLoad = makeCudaFallbackStub("oom_load");
    const rLoad = spawnSync(PYTHON, [WORDS_PY, wav], { env: oomLoad.env, encoding: "utf8" });
    expect(rLoad.status).toBe(0);
    expect(rLoad.stderr).toContain("falling back to CPU");
    expect(oomLoad.readTrace().filter((e) => e.op === "load_model").map((e) => e.device)).toEqual([
      "cuda",
      "cpu",
    ]);

    const oomInfer = makeCudaFallbackStub("oom_infer");
    const rInfer = spawnSync(PYTHON, [WORDS_PY, wav], { env: oomInfer.env, encoding: "utf8" });
    expect(rInfer.status).toBe(0);
    expect(rInfer.stderr).toContain("falling back to CPU");
    const inferTrace = oomInfer.readTrace();
    expect(inferTrace.filter((e) => e.op === "generate").map((e) => e.device)).toEqual([
      "cuda",
      "cpu",
    ]);
    const ops = inferTrace.map((e) => e.op);
    const emptyIdx = ops.indexOf("empty_cache");
    const cpuLoadIdx = inferTrace.findIndex((e) => e.op === "load_model" && e.device === "cpu");
    expect(emptyIdx).toBeGreaterThan(-1);
    expect(cpuLoadIdx).toBeGreaterThan(emptyIdx);
  }, 30_000);

  test("runAsrWords acquires GPU lock unless ASR_DEVICE=cpu and releases on exit or SIGTERM", async () => {
    const dir = makeTemp("asr-lock-");
    const lockPath = join(dir, "gpu.lock");

    const rCpu = await runAsrWords({
      python: process.execPath,
      args: ["-e", `process.exit(require("node:fs").existsSync(${JSON.stringify(lockPath)}) ? 2 : 0)`],
      film: dir,
      env: { ...process.env, ASR_DEVICE: "cpu", LIVE_GPU_LOCK: lockPath },
      timeoutMs: 10_000,
    });
    expect(rCpu.status).toBe(0);

    const rGpu = await runAsrWords({
      python: process.execPath,
      args: ["-e", `process.exit(require("node:fs").existsSync(${JSON.stringify(lockPath)}) ? 0 : 3)`],
      film: dir,
      env: { ...process.env, ASR_DEVICE: "", LIVE_GPU_LOCK: lockPath },
      timeoutMs: 10_000,
      minFreeVramMb: 0,
    });
    expect(rGpu.status).toBe(0);
    expect(existsSync(lockPath)).toBe(false);

    const runnerScript = join(dir, "run.ts");
    const childHolder = join(dir, "holder.ts");
    const readyFile = join(dir, "ready.txt");
    writeFileSync(
      childHolder,
      `import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
createServer().listen(0, "127.0.0.1", () => {
  writeFileSync(${JSON.stringify(readyFile)}, existsSync(${JSON.stringify(lockPath)}) ? "LOCK_PRESENT" : "LOCK_MISSING");
});`,
    );
    writeFileSync(
      runnerScript,
      `import { readFileSync, watch } from "node:fs";
import { runAsrWords } from ${JSON.stringify(join(ROOT, "scripts/voice/words-runner.ts"))};
const w = watch(${JSON.stringify(dir)}, (_, name) => {
  if (name === "ready.txt") {
    w.close();
    console.log(readFileSync(${JSON.stringify(readyFile)}, "utf8"));
    process.emit("SIGTERM");
  }
});
await runAsrWords({ python: process.execPath, args: [${JSON.stringify(childHolder)}], film: ${JSON.stringify(dir)}, timeoutMs: 20000, minFreeVramMb: 0 });`,
    );
    const proc = spawn(process.execPath, [runnerScript], {
      env: { ...process.env, ASR_DEVICE: "", LIVE_GPU_LOCK: lockPath },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (d: string) => {
      stdout += d;
    });
    const code = await new Promise<number | null>((res) => proc.on("close", (c) => res(c)));
    expect(code).toBe(143);
    expect(stdout).toContain("LOCK_PRESENT");
    expect(existsSync(lockPath)).toBe(false);
  }, 20_000);

  test("mix.py _render_scene_samples sets LIVE_CHROME_SWIFTSHADER=1 in child environment", () => {
    const dir = makeTemp("mix-swiftshader-");
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "sound/sfx"), { recursive: true });
    mkdirSync(join(dir, "renders/live"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json", sfx: "sound/sfx" } }),
    );
    writeFileSync(join(dir, "src/scene.ts"), "export const scene = {};\n");
    writeFileSync(
      join(dir, "src/timeline/cam.json"),
      JSON.stringify([{ t: 0, p: [0, 1.6, 5], l: [0, 1.6, 0] }]),
    );
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.4, voice: { lines: [], warp: [] } }));
    writeFileSync(join(dir, "sound/sfx/beep.wav"), makeWav(0.3, 48000, 2));
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({
        voice: false,
        beds: [],
        sfx: [{ name: "beep", file: "beep.wav", at: 0, gain: -6, spatial: { target: "hero" } }],
      }),
    );

    const binDir = join(dir, "bin");
    mkdirSync(binDir);
    const capturePath = join(dir, "env.json");
    const bunCmd = join(binDir, process.platform === "win32" ? "bun.cmd" : "bun");
    const probeJs = join(dir, "probe.mjs");
    writeFileSync(
      probeJs,
      `import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args.includes("spatial-samples")) {
  writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ swift: process.env.LIVE_CHROME_SWIFTSHADER }));
  const hero = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i), [0, 1.6, 0]]));
  console.log("SPATIAL-SAMPLES " + JSON.stringify({ positions: { hero }, cameras: {} }));
} else {
  const res = spawnSync(process.execPath, args, { stdio: "inherit" });
  process.exit(res.status ?? 1);
}`,
    );
    if (process.platform === "win32") {
      writeFileSync(bunCmd, `@echo off\r\n"${process.execPath}" "${probeJs}" %*\r\n`);
    } else {
      writeFileSync(bunCmd, `#!/bin/sh\nexec "${process.execPath}" "${probeJs}" "$@"\n`, { mode: 0o755 });
    }

    const env = { ...process.env, PATH: `${binDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}` };
    delete env.LIVE_CHROME_SWIFTSHADER;
    const pyRun = spawnSync(PYTHON, [MIX_PY, "--raw", join(dir, "out.wav")], {
      cwd: dir,
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    if (pyRun.status !== 0) {
      throw new Error(`mix.py exited ${pyRun.status}: ${pyRun.stderr || pyRun.stdout}`);
    }
    expect(pyRun.status).toBe(0);
    expect(JSON.parse(readFileSync(capturePath, "utf8"))).toEqual({ swift: "1" });
  }, 30_000);

  test("qc extractReferenceFrames fast pre-roll at t > 4s is bit-identical to sequential decode", () => {
    const dir = makeTemp("qc-fast-seek-");
    const vid = join(dir, "ref.mp4");
    const gen = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=128x72:r=15:d=8",
        "-c:v",
        "libx264",
        "-g",
        "30",
        "-pix_fmt",
        "yuv420p",
        vid,
      ],
      { encoding: "utf8", timeout: 30_000 },
    );
    expect(gen.status).toBe(0);

    const extracted = extractReferenceFrames(vid, [1.2, 6.4], dir);
    expect(typeof extracted).toBe("object");
    if (typeof extracted === "string") throw new Error(extracted);

    const offsetDir = join(dir, "offset-out");
    mkdirSync(offsetDir, { recursive: true });
    const offsetVid = join(dir, "offset.mp4");
    const shift = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-i", vid, "-c", "copy", "-output_ts_offset", "10", offsetVid],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(shift.status).toBe(0);
    const offsetExtracted = extractReferenceFrames(offsetVid, [6.4], offsetDir);
    expect(typeof offsetExtracted).toBe("object");
    if (typeof offsetExtracted === "string") throw new Error(offsetExtracted);
    expect(createHash("sha256").update(readFileSync(offsetExtracted.frameByAt.get(6.4)!.png)).digest("hex")).toBe(
      createHash("sha256").update(readFileSync(extracted.frameByAt.get(6.4)!.png)).digest("hex"),
    );

    for (const at of [1.2, 6.4]) {
      const got = extracted.frameByAt.get(at)!;
      const seqPng = join(dir, `seq_${got.frame}.png`);
      const seq = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", vid, "-vf", `select='eq(n\\,${got.frame})'`, "-frames:v", "1", "-fps_mode", "passthrough", seqPng], { encoding: "utf8", timeout: 20_000 });
      expect(seq.status).toBe(0);
      expect(createHash("sha256").update(readFileSync(got.png)).digest("hex")).toBe(createHash("sha256").update(readFileSync(seqPng)).digest("hex"));
    }
  }, 30_000);

  test("streaming auditLightingTarget matches buffered RGBA decode bit-for-bit", async () => {
    const dir = makeTemp("lighting-stream-");
    const vid = join(dir, "sample.mp4");
    const gen = spawnSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x222222:s=320x180:r=15:d=2.4,drawbox=x=0:y=90:w=320:h=90:color=0xb0b0b0:t=fill[a];color=c=0x555555:s=320x180:r=15:d=2.4,drawbox=x=0:y=90:w=320:h=90:color=0xd0d0d0:t=fill[b];[a][b]overlay=enable='gte(t,1.2)'",
        "-pix_fmt",
        "yuv420p",
        vid,
      ],
      { encoding: "utf8", timeout: 20_000 },
    );
    expect(gen.status).toBe(0);

    const streamed = await auditLightingTarget(vid, { fps: 10, cuts: [] });
    expect(typeof streamed).toBe("object");
    if (typeof streamed === "string") throw new Error(streamed);

    const outW = 284;
    const outH = 160;
    const raw = spawnSync(
      "ffmpeg",
      ["-v", "error", "-nostdin", "-i", vid, "-vf", `fps=10,scale=${outW}:${outH}:flags=neighbor`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
      { maxBuffer: 64 * 1024 * 1024, timeout: 20_000 },
    );
    expect(raw.status).toBe(0);
    const frameBytes = outW * outH * 4;
    const buf = raw.stdout as Buffer;
    const count = Math.floor(buf.length / frameBytes);
    const frames = [];
    for (let i = 0; i < count; i++) {
      frames.push({
        t: i / 10,
        metrics: measureLightingFrame(
          new Uint8Array(buf.buffer, buf.byteOffset + i * frameBytes, frameBytes),
          outW,
          outH,
          { decimate: false },
        ),
      });
    }
    const buffered = evaluateLightingSequence(frames, { fps: 10, cuts: [] });
    expect(streamed.result).toEqual(buffered);
  }, 30_000);
});
