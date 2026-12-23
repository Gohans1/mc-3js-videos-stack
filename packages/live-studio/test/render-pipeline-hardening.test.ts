import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createApi } from "../src/api.mjs";
import { basisAssetFile, resolveBasisDir } from "../src/basis-assets.mjs";
import { acquireChromeProfile } from "../src/chrome-profile.mjs";
import { createChunkStreamStore } from "../src/chunk-stream.mjs";
import { openFilm, STUDIO } from "../src/film.mjs";
import { formatVramSummary, parseNvidiaSmiProcesses } from "../src/gpu-lock.mjs";
import {
  computeRenderBuildInputs,
  pruneRenderCache,
  touchRenderCacheEntry,
} from "../src/render-cache.mjs";
import {
  createChromeStderrMonitor,
  matchChromeGpuCrash,
} from "../src/render-health.mjs";
import { DEFAULT_RETRY_DELAY_MS, isTransientGpuError } from "../src/render-retry.mjs";
import { pushTopLightingCandidate } from "../render/lighting.ts";
import { still } from "../render/lab.ts";
import { CHROME, NO_CHROME } from "./helpers/chrome.mjs";

describe("/__basis/ transcoder serving", () => {
  test("resolves Three.js basis transcoder files and rejects traversal", () => {
    const basisDir = resolveBasisDir(STUDIO);
    expect(basisDir).toBeTruthy();
    const js = basisAssetFile(STUDIO, "/__basis/basis_transcoder.js");
    const wasm = basisAssetFile(STUDIO, "/__basis/basis_transcoder.wasm");
    expect(js && existsSync(js)).toBe(true);
    expect(wasm && existsSync(wasm)).toBe(true);

    expect(basisAssetFile(STUDIO, "/__basis/../package.json")).toBeNull();
    expect(basisAssetFile(STUDIO, "/__basis/%2e%2e/package.json")).toBeNull();
    expect(basisAssetFile(STUDIO, "/__basis/missing.wasm")).toBeNull();
    expect(basisAssetFile(STUDIO, "/other/basis_transcoder.js")).toBeNull();
  });
});

describe("Chrome stderr GPU crash fail-fast monitor", () => {
  test("detects fatal GPU crash lines across fragmented chunks and ignores normal logs", () => {
    expect(matchChromeGpuCrash("[1234:5678:ERROR:gpu_process_host.cc(991)] GPU process exited unexpectedly: exit_code=34")).toContain("GPU process exited");
    expect(matchChromeGpuCrash("The GPU process has crashed 1 time(s)")).toContain("GPU process has crashed");
    expect(matchChromeGpuCrash("WebGL: INVALID_OPERATION: useProgram: program not valid")).toContain("useProgram: program not valid");
    expect(matchChromeGpuCrash("D3D11 device removed (DXGI_ERROR_DEVICE_HUNG)")).toContain("D3D11");
    expect(matchChromeGpuCrash("[1234:5678:ERROR:gl_context.cc(100)] GL_OUT_OF_MEMORY: Out of memory")).toContain("GL_OUT_OF_MEMORY");
    expect(matchChromeGpuCrash("[1234:5678:FATAL:memory.cc(42)] Out of memory.")).toContain("Out of memory");
    expect(matchChromeGpuCrash("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")).toContain("JavaScript heap out of memory");
    expect(matchChromeGpuCrash('[1234:5678:INFO:CONSOLE(42)] "checking out of memory recovery"')).toBeNull();
    expect(matchChromeGpuCrash('[1234:5678:INFO:CONSOLE(1)] "WebGL: INVALID_OPERATION: useProgram: program not valid"')).toContain("useProgram: program not valid");
    expect(matchChromeGpuCrash("INFO: DevTools listening on ws://127.0.0.1:9222")).toBeNull();

    const hits: string[] = [];
    const mon = createChromeStderrMonitor((reason) => hits.push(reason));
    mon.push("benign startup line\n[12:34] GPU process ");
    expect(hits).toEqual([]);
    mon.push("exited unexpectedly: exit_code=34\nsecond GPU process has crashed 2 time(s)\n");
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain("GPU process exited unexpectedly");
    expect(isTransientGpuError(hits[0])).toBe(true);
  });
});

describe("lab.ts still() readback guard", () => {
  test("rejects null or zero-byte canvas.toBlob readbacks instead of uploading empty frames", async () => {
    const nullCanvas = {
      toBlob(cb: (b: Blob | null) => void) {
        cb(null);
      },
    };
    await expect(still("poster_1s.png", nullCanvas)).rejects.toThrow(/empty|null|toBlob/i);

    const emptyCanvas = {
      toBlob(cb: (b: Blob | null) => void) {
        cb(new Blob([]));
      },
    };
    await expect(still("still_1s.jpg", emptyCanvas)).rejects.toThrow(/empty|null|toBlob/i);
  });
});

describe("streaming chunk store (StreamTarget -> Bun temp file -> atomic rename)", () => {
  test("supports out-of-order positional writes, atomic finalize, and abort cleanup leaving existing chunk intact", () => {
    const dir = mkdtempSync(join(tmpdir(), "chunk-stream-"));
    try {
      const dest = join(dir, "c00.mp4");
      writeFileSync(dest, "OLD-CHUNK");

      const store = createChunkStreamStore();
      const s1 = store.start(dest, { kind: "chunk", index: 0 });
      store.write(s1.id, 8, Buffer.from("WORLD!"));
      store.write(s1.id, 0, Buffer.from("HEADER00"));
      expect(readFileSync(dest, "utf8")).toBe("OLD-CHUNK");
      const meta = store.finish(s1.id);
      expect(meta.dest).toBe(dest);
      expect(readFileSync(dest, "utf8")).toBe("HEADER00WORLD!");

      const s2 = store.start(dest, { kind: "chunk", index: 0 });
      store.write(s2.id, 0, Buffer.from("CORRUPT"));
      store.abort(s2.id);
      expect(readFileSync(dest, "utf8")).toBe("HEADER00WORLD!");
      expect(existsSync(s2.tmpPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("render-cache LRU pruning & focused build inputs", () => {
  test("prunes oldest entries beyond keep limit while protecting active build signature", () => {
    const root = mkdtempSync(join(tmpdir(), "render-cache-lru-"));
    try {
      const now = Date.now();
      for (let i = 0; i < 6; i++) {
        const entry = join(root, `sig-${i}`);
        mkdirSync(entry, { recursive: true });
        writeFileSync(join(entry, ".render-meta.json"), JSON.stringify({ sig: `sig-${i}` }));
        const t = new Date(now - (6 - i) * 60_000);
        utimesSync(join(entry, ".render-meta.json"), t, t);
        utimesSync(entry, t, t);
      }
      touchRenderCacheEntry(join(root, "sig-0"));
      const removed = pruneRenderCache(root, { keep: 4, protect: ["sig-1"] });
      expect(removed).toContain("sig-2");
      expect(existsSync(join(root, "sig-0"))).toBe(true);
      expect(existsSync(join(root, "sig-1"))).toBe(true);
      expect(existsSync(join(root, "sig-4"))).toBe(true);
      expect(existsSync(join(root, "sig-5"))).toBe(true);
      expect(existsSync(join(root, "sig-2"))).toBe(false);
      expect(existsSync(join(root, "sig-3"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("computeRenderBuildInputs excludes unrelated Studio UI and server files in live-studio/src", () => {
    const files = computeRenderBuildInputs(STUDIO);
    const rels = files.map((f) => f.replaceAll("\\", "/"));
    expect(rels.some((p) => p.endsWith("/render/page.ts"))).toBe(true);
    expect(rels.some((p) => p.endsWith("/src/shutter.ts"))).toBe(true);
    expect(rels.some((p) => p.endsWith("/src/api.mjs"))).toBe(false);
    expect(rels.some((p) => p.endsWith("/src/live.mjs"))).toBe(false);
    expect(rels.some((p) => p.endsWith("/src/cli-catalog.ts"))).toBe(false);
    expect(rels.some((p) => p.includes("/test/"))).toBe(false);
  });
});

describe("Chrome retry slot isolation, temp disk-cache-dir & retry cooldown", () => {
  test("holding previous attempt slot forces retry onto a distinct slot and provisions a clean temp diskCacheDir", () => {
    const renders = mkdtempSync(join(tmpdir(), "chrome-slot-retry-"));
    try {
      const p1 = acquireChromeProfile(renders);
      expect(p1.slot).toBe(0);
      expect(p1.diskCacheDir).toBeTruthy();
      expect(existsSync(p1.diskCacheDir)).toBe(true);

      const p2 = acquireChromeProfile(renders);
      expect(p2.slot).toBe(1);
      expect(p2.dir).not.toBe(p1.dir);
      expect(p2.diskCacheDir).not.toBe(p1.diskCacheDir);

      const cache1 = p1.diskCacheDir;
      p1.release();
      expect(existsSync(cache1)).toBe(false);
      p2.release();
    } finally {
      rmSync(renders, { recursive: true, force: true });
    }
  });

  test("default GPU crash retry cooldown is >= 2000ms", () => {
    expect(DEFAULT_RETRY_DELAY_MS).toBeGreaterThanOrEqual(2000);
  });
});

describe("lighting.ts bounded candidate selection", () => {
  test("keeps at most MAX_STILLS highest-scoring candidates spaced >= 0.8s apart", () => {
    const list: Array<{ t: number; score: number; rgba: Uint8ClampedArray }> = [];
    for (let i = 0; i < 40; i++) {
      pushTopLightingCandidate(
        list,
        { t: i * 0.5, score: (i * 17) % 100, rgba: new Uint8ClampedArray(4) },
        6,
        0.8,
      );
    }
    expect(list.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < list.length; i++) {
      expect(list[i - 1]!.score).toBeGreaterThanOrEqual(list[i]!.score);
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        expect(Math.abs(list[i]!.t - list[j]!.t)).toBeGreaterThanOrEqual(0.8);
      }
    }
    const near: Array<{ t: number; score: number; rgba: Uint8ClampedArray }> = [];
    pushTopLightingCandidate(near, { t: 2.0, score: 20, rgba: new Uint8ClampedArray(4) }, 6, 0.8);
    pushTopLightingCandidate(near, { t: 2.3, score: 50, rgba: new Uint8ClampedArray(4) }, 6, 0.8);
    expect(near.length).toBe(1);
    expect(near[0]!.t).toBe(2.3);
    expect(near[0]!.score).toBe(50);
  });
});

describe("GPU VRAM telemetry formatting & nvidia-smi process parsing", () => {
  test("parses both numeric and WDDM [N/A] nvidia-smi process rows and emits 80% projected 1440p warning", () => {
    const procs = parseNvidiaSmiProcesses(
      [
        "1234, C:\\Windows\\explorer.exe, [N/A]",
        "5678, C:\\repo\\vault\\tools\\chrome-headless-shell\\chrome-headless-shell.exe, [N/A]",
        "9012, python.exe, 2400",
      ].join("\n"),
    );
    expect(procs[0]).toEqual({ pid: 9012, name: "python.exe", usedMb: 2400 });
    expect(procs.some((p) => p.pid === 5678 && p.name === "chrome-headless-shell.exe")).toBe(true);

    const summary = formatVramSummary({
      totalMb: 6144,
      peakUsedMb: 4600,
      freeMb: 1500,
      sceneMemory: { textures: 210, geometries: 95 },
      draft: true,
      W: 720,
      H: 1280,
    });
    expect(summary.line).toContain("peak 4600/6144 MB");
    expect(summary.line).toContain("210 textures");
    expect(summary.warning).toContain("[VRAM WARNING]");
  });
});

describe("end-to-end render.mjs & live-studio API integration", () => {
  const RENDER_CLI = join(STUDIO, "render.mjs");

  test("live-studio API server serves /__basis/ transcoder files with proper MIME and blocks traversal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "api-basis-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 1; export const SHOTS_OUT = [];\n");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": {} }));
      const film = openFilm(dir, { send: () => {}, activity: { add: () => {}, list: () => [] } });
      try {
        const api = createApi(film, {
          page: { html: () => "", error: () => null, dir },
          events: new Set(),
          send: () => {},
        });
        const wasmRes = await api.request("/__basis/basis_transcoder.wasm");
        expect(wasmRes.status).toBe(200);
        expect(wasmRes.headers.get("content-type")).toContain("application/wasm");
        const bytes = new Uint8Array(await wasmRes.arrayBuffer());
        expect([...bytes.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d]);

        const jsRes = await api.request("/__basis/basis_transcoder.js");
        expect(jsRes.status).toBe(200);
        expect(jsRes.headers.get("content-type")).toContain("javascript");

        const evilRes = await api.request("/__basis/..%2Fpackage.json");
        expect(evilRes.status).toBe(404);
      } finally {
        film.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("render.mjs validates --encoder and --fresh-chrome-per-chunk flags", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-flags-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 1; export const SHOTS_OUT = [];\n");
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: process.execPath } }));

      const badEnc = spawnSync("bun", [RENDER_CLI, "clip", "--encoder", "nvenc"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(badEnc.status).toBe(2);
      expect(badEnc.stderr).toContain("--encoder must be auto, hw or sw");

      const badTarget = spawnSync("bun", [RENDER_CLI, "stills", "--encoder", "sw"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(badTarget.status).toBe(2);
      expect(badTarget.stderr).toContain("--encoder is for render clip, all or final");

      const badRecycle = spawnSync("bun", [RENDER_CLI, "stills", "--fresh-chrome-per-chunk"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(badRecycle.status).toBe(2);
      expect(badRecycle.stderr).toContain("--fresh-chrome-per-chunk is for render clip, all or final");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.skipIf(!!NO_CHROME)("render.mjs aborts with non-zero exit and rejects /still and /done on Chrome stderr GPU crash", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-stderr-crash-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        `export const DURATION = 1;
export const SHOTS_OUT = [{ t: 0 }];
export async function buildScene(canvas, W, H) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  return async () => {
    console.error("WebGL: INVALID_OPERATION: useProgram: program not valid");
    await new Promise((r) => setTimeout(r, 250));
    ctx.fillRect(0, 0, W, H);
  };
}
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: CHROME } }),
      );

      const res = spawnSync("bun", [RENDER_CLI, "stills", "--at", "1", "--retries", "0", "--fresh-cache"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 45_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stderr).toContain("useProgram: program not valid");
      expect(existsSync(join(dir, "renders/still_1s.jpg"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 55_000);

  test.skipIf(!!NO_CHROME)("a broken shader on a lab page is one ERROR SHADER, not a GPU crash to retry", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-lab-shader-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "lab"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 1;\n");
      writeFileSync(
        join(dir, "lab/shader.ts"),
        `import { canvas, done, still } from "live-studio/lab";
import * as THREE from "three";
const renderer = new THREE.WebGLRenderer({ canvas: canvas() });
const scene = new THREE.Scene();
const broken = new THREE.ShaderMaterial({ fragmentShader: "void main() { gl_FragColor = vec4(uTime); }" });
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), broken));
renderer.render(scene, new THREE.Camera());
await still("lab.png", canvas());
await done();
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: CHROME } }),
      );

      const res = spawnSync("bun", [RENDER_CLI, "stills", "--entry", "lab/shader.ts", "--fresh-cache"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 45_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stderr).toContain("ERROR SHADER: ");
      expect(res.stderr).toContain("'uTime' : undeclared identifier");
      expect(res.stdout + res.stderr).not.toContain("Chrome GPU crash");
      expect(existsSync(join(dir, "renders/lab.png"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 55_000);

  test.skipIf(!!NO_CHROME)("render.mjs serves /__basis/ and streams valid MP4 chunks via StreamTarget on SwiftShader", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-stream-basis-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.2 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        `export const DURATION = 0.2;
export const SHOTS_OUT = [{ t: 0 }];
export async function buildScene(canvas, W, H) {
  const res = await fetch("/__basis/basis_transcoder.wasm");
  if (!res.ok) throw new Error("missing /__basis/ wasm: " + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] !== 0x00 || bytes[1] !== 0x61) throw new Error("invalid wasm header");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  return (t) => {
    ctx.fillStyle = "rgb(" + Math.round(t * 255) + ", 120, 200)";
    ctx.fillRect(0, 0, W, H);
  };
}
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: CHROME } }),
      );

      const res = spawnSync(
        "bun",
        [RENDER_CLI, "clip", "--encoder", "sw", "--fresh-cache"],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(0);
      expect(res.stdout).toContain("chunk 0:");
      expect(existsSync(join(dir, "renders/chunks/c00.mp4"))).toBe(true);
      expect(existsSync(join(dir, "renders/draft_video.mp4"))).toBe(true);

      const probe = spawnSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-count_frames",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=codec_name,nb_read_frames",
          "-of",
          "csv=p=0",
          join(dir, "renders/draft_video.mp4"),
        ],
        { encoding: "utf8", timeout: 10_000 },
      );
      expect(probe.status, probe.stderr).toBe(0);
      expect(probe.stdout.trim()).toMatch(/^h264,[567]$/);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 75_000);
});

describe("a page POST the local server never answers", () => {
  test("names the URL and the size instead of a bare fetch failure", async () => {
    const { post } = await import("../render/lab.ts");
    const closed = Bun.serve({ port: 0, fetch: () => new Response() });
    const url = `http://127.0.0.1:${closed.port}/still/a.jpg`;
    closed.stop(true);
    await expect(post(url, new Blob(["12345"]))).rejects.toThrow(`POST ${url} (5 bytes): the render's local server did not answer`);
  });
});
