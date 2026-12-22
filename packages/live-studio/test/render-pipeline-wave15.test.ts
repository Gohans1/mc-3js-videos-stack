import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { openLessonFiles } from "../src/lesson-files.mjs";
import { createStudioCleanup } from "../src/live.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const STUDIO = join(import.meta.dir, "..");
const RENDER_SCRIPT = join(STUDIO, "render.mjs");
const LIVE_SCRIPT = join(STUDIO, "src/live.mjs");
const tmpDirs: string[] = [];

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

function createFakeFfmpegBin(mode: "fail-normalize" | "fail-concat", logFile: string): string {
  const binDir = makeTempDir("studio-w15-bin-");
  const shimPath = join(binDir, "fake-ffmpeg.mjs");
  const shimCode = `import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), out = args.at(-1), isConcat = args.includes("concat");
const inIdx = args.indexOf("-i"), input = inIdx >= 0 ? args[inIdx + 1] : "";
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ isConcat, input, out }) + "\\n");
if (${JSON.stringify(mode)} === "fail-normalize" && !isConcat && input.endsWith("span_1-2.mp4")) {
  console.error("simulated normalize failure"); process.exit(1);
}
if (${JSON.stringify(mode)} === "fail-concat" && isConcat) {
  if (out) writeFileSync(out, "partial-joined-tmp");
  console.error("simulated concat failure"); process.exit(1);
}
if (out) writeFileSync(out, "normalized-span");
process.exit(0);`;
  writeFileSync(shimPath, shimCode, "utf8");
  if (process.platform === "win32") {
    writeFileSync(join(binDir, "ffmpeg.cmd"), `@echo off\r\n"${process.execPath}" "${shimPath}" %*\r\n`, "utf8");
  } else {
    const shPath = join(binDir, "ffmpeg");
    writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "${shimPath}" "$@"\n`, "utf8");
    chmodSync(shPath, 0o755);
  }
  return binDir;
}

function runJoinSpansFailure(mode: "fail-normalize" | "fail-concat") {
  const root = makeTempDir("studio-w15-join-");
  const projectDir = join(root, "film");
  const rendersDir = join(projectDir, "renders");
  const isolatedTmp = join(root, "tmp");
  mkdirSync(join(projectDir, "src"), { recursive: true });
  mkdirSync(rendersDir, { recursive: true });
  mkdirSync(isolatedTmp, { recursive: true });
  writeFileSync(
    join(projectDir, "package.json"),
    JSON.stringify({ name: "wave15-join-test", "live-studio": { renderFps: 30 } }),
    "utf8",
  );
  writeFileSync(join(projectDir, "src/scene.ts"), "export default () => {};\n", "utf8");
  for (const name of ["span_0-1.mp4", "span_1-2.mp4"]) {
    const made = spawnSync(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=30", "-t", "1", join(rendersDir, name)],
      { encoding: "utf8", timeout: 30_000 },
    );
    expect(made.status).toBe(0);
  }
  const logFile = join(projectDir, "ffmpeg-calls.jsonl");
  const binDir = createFakeFfmpegBin(mode, logFile);
  const res = spawnSync(process.execPath, [RENDER_SCRIPT, "clip", "--join-spans"], {
    cwd: projectDir,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
      TEMP: isolatedTmp,
      TMP: isolatedTmp,
      TMPDIR: isolatedTmp,
    },
  });
  const calls = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { isConcat: boolean; input: string; out: string });
  return { res, calls, rendersDir, isolatedTmp };
}

function makeMinimalValidTriangleGltf(offsetX = 0): string {
  const bytes = new Uint8Array(new Float32Array([offsetX, 0, 0, offsetX + 1, 0, 0, offsetX, 1, 0]).buffer);
  const b64 = Buffer.from(bytes).toString("base64");
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: bytes.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.byteLength, target: 34962 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [offsetX, 0, 0], max: [offsetX + 1, 1, 0] },
    ],
  });
}

const WAVE15_BROWSER_HARNESS = `
import { StrictMode, createElement } from "react";
import { createRoot } from "react-dom/client";
import PropModelPreview from "../app/objects/PropModelPreview";

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const waitFor = async (predicate: () => boolean, timeoutMs = 8000): Promise<void> => {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await nextFrame();
  }
  throw new Error("Timed out waiting for condition");
};
const flushUi = async () => { await nextFrame(); await nextFrame(); await nextFrame(); };

function instrumentCanvasGl() {
  const origAdd = HTMLCanvasElement.prototype.addEventListener;
  const origRemove = HTMLCanvasElement.prototype.removeEventListener;
  const origGetExt = WebGL2RenderingContext.prototype.getExtension;
  const wrappedExts = new WeakSet<object>();
  const listenerCounts = new WeakMap<EventTarget, number>();
  const counters = { loseContextCalls: 0 };
  HTMLCanvasElement.prototype.addEventListener = function (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    if (type === "webglcontextlost") listenerCounts.set(this, (listenerCounts.get(this) ?? 0) + 1);
    return origAdd.call(this, type, listener, options);
  };
  HTMLCanvasElement.prototype.removeEventListener = function (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    if (type === "webglcontextlost") listenerCounts.set(this, Math.max(0, (listenerCounts.get(this) ?? 0) - 1));
    return origRemove.call(this, type, listener, options);
  };
  WebGL2RenderingContext.prototype.getExtension = function (name: string) {
    const ext = origGetExt.call(this, name);
    if (name === "WEBGL_lose_context" && ext && typeof ext === "object" && !wrappedExts.has(ext)) {
      wrappedExts.add(ext);
      const loseExt = ext as WEBGL_lose_context;
      const origLose = loseExt.loseContext.bind(loseExt);
      loseExt.loseContext = () => { counters.loseContextCalls += 1; origLose(); };
    }
    return ext;
  } as typeof WebGL2RenderingContext.prototype.getExtension;
  return {
    counters,
    activeContextLostListeners: (canvas: HTMLCanvasElement) => listenerCounts.get(canvas) ?? 0,
    restore: () => {
      HTMLCanvasElement.prototype.addEventListener = origAdd;
      HTMLCanvasElement.prototype.removeEventListener = origRemove;
      WebGL2RenderingContext.prototype.getExtension = origGetExt;
    },
  };
}

function createHost() {
  const host = document.createElement("div");
  host.style.width = "320px";
  host.style.height = "240px";
  document.body.appendChild(host);
  return { host, root: createRoot(host) };
}

async function testPropModelPreviewUrlChangeWithoutKey() {
  const probe = instrumentCanvasGl();
  const { host, root } = createHost();
  try {
    root.render(createElement(PropModelPreview, { url: "/models/a.gltf" }));
    await waitFor(() => {
      const c = host.querySelector("canvas");
      return c !== null && c.tabIndex === 0 && host.querySelector('p[role="status"]') === null;
    });
    await flushUi();
    const canvasA = host.querySelector("canvas")!;
    const glA = canvasA.getContext("webgl2");
    const firstState = {
      alive: Boolean(glA && !glA.isContextLost()),
      ariaLabel: canvasA.getAttribute("aria-label"),
      tabIndex: canvasA.tabIndex,
      hasFocusRingClass: canvasA.className.includes("focus-visible:ring-2"),
      hostHasAspectClass: (canvasA.parentElement?.className ?? "").includes("aspect-[4/3]"),
      listeners: probe.activeContextLostListeners(canvasA),
    };
    root.render(createElement(PropModelPreview, { url: "/models/b.gltf" }));
    await waitFor(() => {
      const c = host.querySelector("canvas");
      return c !== null && c !== canvasA && c.tabIndex === 0 && host.querySelector('p[role="status"]') === null;
    });
    await flushUi();
    const canvasB = host.querySelector("canvas")!;
    const glB = canvasB.getContext("webgl2");
    const secondState = {
      replacedCanvas: canvasB !== canvasA,
      oldDisconnected: !canvasA.isConnected,
      oldContextLost: Boolean(glA?.isContextLost()),
      oldListeners: probe.activeContextLostListeners(canvasA),
      newAlive: Boolean(glB && !glB.isContextLost()),
      newAriaLabel: canvasB.getAttribute("aria-label"),
      newTabIndex: canvasB.tabIndex,
      newListeners: probe.activeContextLostListeners(canvasB),
      loseContextCalls: probe.counters.loseContextCalls,
      canvasCount: host.querySelectorAll("canvas").length,
    };
    root.unmount();
    await flushUi();
    const afterUnmount = {
      newContextLost: Boolean(glB?.isContextLost()),
      newDisconnected: !canvasB.isConnected,
      newListeners: probe.activeContextLostListeners(canvasB),
      loseContextCalls: probe.counters.loseContextCalls,
      canvasCount: host.querySelectorAll("canvas").length,
    };
    return { firstState, secondState, afterUnmount };
  } finally {
    root.unmount();
    host.remove();
    probe.restore();
  }
}

async function testPropModelPreviewStrictModeMount() {
  const probe = instrumentCanvasGl();
  const { host, root } = createHost();
  try {
    root.render(createElement(StrictMode, null, createElement(PropModelPreview, { url: "/models/a.gltf" })));
    await waitFor(() => {
      const c = host.querySelector("canvas");
      return c !== null && c.tabIndex === 0 && host.querySelector('p[role="status"]') === null;
    });
    await flushUi();
    const canvas = host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2");
    const mounted = {
      alive: Boolean(gl && !gl.isContextLost()),
      tabIndex: canvas.tabIndex,
      ariaLabel: canvas.getAttribute("aria-label"),
      canvasCount: host.querySelectorAll("canvas").length,
      listeners: probe.activeContextLostListeners(canvas),
    };
    root.unmount();
    await flushUi();
    return {
      mounted,
      afterUnmount: {
        contextLost: Boolean(gl?.isContextLost()),
        disconnected: !canvas.isConnected,
        listeners: probe.activeContextLostListeners(canvas),
        canvasCount: host.querySelectorAll("canvas").length,
      },
    };
  } finally {
    root.unmount();
    host.remove();
    probe.restore();
  }
}

Object.assign(window, { testPropModelPreviewUrlChangeWithoutKey, testPropModelPreviewStrictModeMount });
`;

async function openWave15BrowserPage() {
  const virtualEntry = join(STUDIO, "test/.wave15-browser-virtual.tsx");
  const built = await Bun.build({
    entrypoints: [virtualEntry],
    target: "browser",
    plugins: [{
      name: "wave15-virtual-browser",
      setup(build) {
        build.onResolve({ filter: /wave15-browser-virtual\.tsx$/ }, () => ({ path: virtualEntry, namespace: "wave15" }));
        build.onLoad({ filter: /.*/, namespace: "wave15" }, () => ({ contents: WAVE15_BROWSER_HARNESS, loader: "tsx", resolveDir: join(STUDIO, "test") }));
      },
    }],
  });
  if (!built.success) throw new AggregateError(built.logs, "could not bundle wave15 browser harness");
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const modelA = makeMinimalValidTriangleGltf(0);
  const modelB = makeMinimalValidTriangleGltf(2);
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/models/a.gltf") return new Response(modelA, { headers: { "content-type": "model/gltf+json" } });
      if (path === "/models/b.gltf") return new Response(modelB, { headers: { "content-type": "model/gltf+json" } });
      const file = files.get(path);
      return file
        ? new Response(file)
        : new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
            headers: { "content-type": "text/html" },
          });
    },
  });
  let view: Awaited<ReturnType<typeof createSwiftShaderWebView>>;
  try {
    view = await createSwiftShaderWebView({ webgl: true });
  } catch {
    view = await createSwiftShaderWebView({ webgl: true });
  }
  try {
    await view.navigate(server.url.href);
  } catch (err) {
    view.close();
    server.stop(true);
    throw err;
  }
  return {
    run: <T,>(expr: string) => view.evaluate(expr) as Promise<T>,
    close: () => {
      view.close();
      server.stop(true);
    },
  };
}

describe("Wave-15 render.mjs --join-spans error cleanup", () => {
  test("deletes normDir when ffmpeg fails during span normalization", () => {
    const { res, calls, rendersDir, isolatedTmp } = runJoinSpansFailure("fail-normalize");
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("ERROR failed to normalize span_1-2.mp4");
    expect(calls.length).toBe(2);
    const normDir = dirname(calls[0]!.out);
    expect(normDir.startsWith(isolatedTmp)).toBe(true);
    expect(existsSync(normDir)).toBe(false);
    expect(readdirSync(isolatedTmp).filter((n) => n.startsWith("render-join-spans-"))).toEqual([]);
    expect(readdirSync(rendersDir).filter((n) => n.endsWith(".tmp.mp4"))).toEqual([]);
    expect(existsSync(join(rendersDir, "draft_video.mp4"))).toBe(false);
  }, 20_000);

  test("deletes normDir and partial joinedTmp when ffmpeg concat fails", () => {
    const { res, calls, rendersDir, isolatedTmp } = runJoinSpansFailure("fail-concat");
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("ERROR join-spans failed");
    const concatCall = calls.find((c) => c.isConcat);
    expect(concatCall).toBeDefined();
    expect(existsSync(dirname(calls[0]!.out))).toBe(false);
    expect(concatCall!.out.endsWith(".tmp.mp4")).toBe(true);
    expect(existsSync(concatCall!.out)).toBe(false);
    expect(readdirSync(isolatedTmp).filter((n) => n.startsWith("render-join-spans-"))).toEqual([]);
    expect(readdirSync(rendersDir).filter((n) => n.endsWith(".tmp.mp4"))).toEqual([]);
    expect(existsSync(join(rendersDir, "draft_video.mp4"))).toBe(false);
  }, 20_000);
});

describe("Wave-15 live.mjs shutdown and bind-error cleanup", () => {
  test("closes voicePlayground, unregisters lesson watchers, and stops film on bind error idempotently", () => {
    const lessonsRoot = makeTempDir("studio-w15-lessons-");
    const filmLessonsDir = join(lessonsRoot, "film");
    const globalLessonsDir = join(lessonsRoot, "global");
    mkdirSync(filmLessonsDir, { recursive: true });
    mkdirSync(globalLessonsDir, { recursive: true });
    const counts = { soundKitUnwatch: 0, voiceClose: 0, cliStop: 0, pageClose: 0, filmStop: 0, cleanStudioFile: 0, lessonUnwatchA: 0, lessonUnwatchB: 0, lateLessonUnwatch: 0 };
    const unwatchFilm = openLessonFiles(filmLessonsDir).watch(() => {});
    const unwatchGlobal = openLessonFiles(globalLessonsDir).watch(() => {});
    const cleanup = createStudioCleanup({
      voicePlayground: { close: () => { counts.voiceClose += 1; } },
      cliRunner: { stopActive: () => { counts.cliStop += 1; } },
      page: { close: () => { counts.pageClose += 1; } },
      film: { stop: () => { counts.filmStop += 1; } },
      cleanStudioFile: () => { counts.cleanStudioFile += 1; },
    });
    cleanup.setSoundKitUnwatch(() => { counts.soundKitUnwatch += 1; });
    cleanup.addLessonUnwatch(() => { counts.lessonUnwatchA += 1; unwatchFilm(); });
    cleanup.addLessonUnwatch(() => { counts.lessonUnwatchB += 1; unwatchGlobal(); });

    expect(cleanup.isStopped()).toBe(false);
    cleanup.stopOnBindError();
    expect(cleanup.isStopped()).toBe(true);
    expect(counts).toEqual({ soundKitUnwatch: 1, voiceClose: 1, cliStop: 1, pageClose: 1, filmStop: 1, cleanStudioFile: 1, lessonUnwatchA: 1, lessonUnwatchB: 1, lateLessonUnwatch: 0 });

    cleanup.stopCli();
    expect(counts.soundKitUnwatch).toBe(1);
    expect(counts.lessonUnwatchA).toBe(1);
    expect(counts.lessonUnwatchB).toBe(1);
    expect(counts.voiceClose).toBe(2);
    cleanup.addLessonUnwatch(() => { counts.lateLessonUnwatch += 1; });
    expect(counts.lateLessonUnwatch).toBe(1);
  });

  test("releases film resources and exits 1 cleanly when studio port is already in use", () => {
    const blocker = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("occupied") });
    const filmDir = makeTempDir("studio-w15-live-bind-");
    mkdirSync(join(filmDir, "src"), { recursive: true });
    writeFileSync(join(filmDir, "package.json"), JSON.stringify({ name: "wave15-bind-test", "live-studio": {} }), "utf8");
    writeFileSync(join(filmDir, "src/scene.ts"), "export const EDIT = { end: 1 }; export default () => {};\n", "utf8");
    try {
      const res = spawnSync(process.execPath, [LIVE_SCRIPT, String(blocker.port)], {
        cwd: filmDir,
        encoding: "utf8",
        env: { ...process.env, LIVE_PROJECT: filmDir },
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain(`port ${blocker.port} is already in use`);
      expect(existsSync(join(filmDir, "renders/live/studio.json"))).toBe(false);
      rmSync(filmDir, { recursive: true, force: true });
      expect(existsSync(filmDir)).toBe(false);
    } finally {
      blocker.stop(true);
    }
  }, 20_000);
});

describe("Wave-15 PropModelPreview fresh canvas per effect", () => {
  let page: Awaited<ReturnType<typeof openWave15BrowserPage>> | null = null;
  beforeAll(async () => { page = await openWave15BrowserPage(); }, 45_000);
  afterAll(() => { page?.close(); page = null; });

  test("replaces canvas on url change without key so WebGL context is never trapped lost", async () => {
    const res = await page!.run<{
      firstState: Record<string, unknown>;
      secondState: Record<string, unknown>;
      afterUnmount: Record<string, unknown>;
    }>("testPropModelPreviewUrlChangeWithoutKey()");
    expect(res.firstState).toEqual({
      alive: true,
      ariaLabel: "3D preview. Use arrow keys to rotate.",
      tabIndex: 0,
      hasFocusRingClass: true,
      hostHasAspectClass: true,
      listeners: 2,
    });
    expect(res.secondState).toEqual({
      replacedCanvas: true,
      oldDisconnected: true,
      oldContextLost: true,
      oldListeners: 0,
      newAlive: true,
      newAriaLabel: "3D preview. Use arrow keys to rotate.",
      newTabIndex: 0,
      newListeners: 2,
      loseContextCalls: 1,
      canvasCount: 1,
    });
    expect(res.afterUnmount).toEqual({
      newContextLost: true,
      newDisconnected: true,
      newListeners: 0,
      loseContextCalls: 2,
      canvasCount: 0,
    });
  }, 45_000);

  test("mounts cleanly with a live WebGL context under React StrictMode", async () => {
    const res = await page!.run<{
      mounted: Record<string, unknown>;
      afterUnmount: Record<string, unknown>;
    }>("testPropModelPreviewStrictModeMount()");
    expect(res.mounted).toEqual({
      alive: true,
      tabIndex: 0,
      ariaLabel: "3D preview. Use arrow keys to rotate.",
      canvasCount: 1,
      listeners: 2,
    });
    expect(res.afterUnmount).toEqual({
      contextLost: true,
      disconnected: true,
      listeners: 0,
      canvasCount: 0,
    });
  }, 45_000);
});
