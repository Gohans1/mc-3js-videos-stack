import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { isPidAlive } from "../src/gpu-lock.mjs";
import { tinyMp4 } from "./helpers/tiny-mp4.mjs";

const STUDIO = join(import.meta.dir, "..");
const RENDER_SCRIPT = join(STUDIO, "render.mjs");
const REFS_MODULE = join(STUDIO, "app/notes/refs.ts");
const tmpDirs: string[] = [];
let stubChromePath = "";

const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

beforeAll(() => {
  const dir = makeTempDir("studio-w16-chrome-");
  const src = join(dir, "stub-chrome.mjs");
  writeFileSync(
    src,
    `const url = process.argv.find((a) => a.startsWith("http://127.0.0.1:"));
if (!url) process.exit(2);
const base = url.endsWith("/") ? url : url + "/";
if (process.env.WAVE16_STUB_MODE === "clip") {
  const c = await fetch(base + "chunk/0", { method: "POST", body: ${tinyMp4()} });
  if (!c.ok) process.exit(3);
  const d = await fetch(base + "done", { method: "POST", body: "1" });
  if (!d.ok) process.exit(4);
} else {
  const s = await fetch(base + "still/still_1s.jpg", { method: "POST", body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });
  if (!s.ok) process.exit(5);
  const d = await fetch(base + "done", { method: "POST", body: "" });
  if (!d.ok) process.exit(6);
}
process.exit(0);
`,
    "utf8",
  );
  if (process.platform === "win32") {
    stubChromePath = join(dir, "stub-chrome.exe");
    const built = spawnSync(process.execPath, ["build", "--compile", src, "--outfile", stubChromePath], {
      encoding: "utf8",
      timeout: 20_000,
    });
    if (built.status !== 0) throw new Error(`Failed to compile stub chrome: ${built.stderr}`);
  } else {
    stubChromePath = join(dir, "stub-chrome");
    writeFileSync(stubChromePath, `#!/bin/sh\nexec "${process.execPath}" "${src}" "$@"\n`, "utf8");
    chmodSync(stubChromePath, 0o755);
  }
}, 20_000);

afterAll(() => {
  for (const dir of tmpDirs) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

function writeBinShim(dir: string, name: string, mjsBody: string): string {
  const mjsPath = join(dir, `${name}.mjs`);
  writeFileSync(mjsPath, mjsBody, "utf8");
  if (process.platform === "win32") {
    const cmdPath = join(dir, `${name}.cmd`);
    writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${mjsPath}" %*\r\n`, "utf8");
    return cmdPath;
  }
  const shPath = join(dir, name);
  writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "${mjsPath}" "$@"\n`, "utf8");
  chmodSync(shPath, 0o755);
  return shPath;
}

function createFakeFilm(root: string) {
  const projectDir = join(root, "film");
  const rendersDir = join(projectDir, "renders");
  const isolatedTmp = join(root, "tmp");
  mkdirSync(join(projectDir, "src"), { recursive: true });
  mkdirSync(rendersDir, { recursive: true });
  mkdirSync(isolatedTmp, { recursive: true });
  writeFileSync(join(projectDir, "src/edit.json"), JSON.stringify({ end: 1 }), "utf8");
  writeFileSync(join(projectDir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n', "utf8");
  writeFileSync(
    join(projectDir, "src/scene.ts"),
    "export const DURATION = 1;\nexport const SHOTS = [];\nexport const SHOTS_OUT = [];\nexport function buildScene() { return { draw() {} }; }\n",
    "utf8",
  );
  writeFileSync(
    join(projectDir, "package.json"),
    JSON.stringify({ name: "wave16-render-test", "live-studio": { chrome: stubChromePath, renderFps: 30 } }),
    "utf8",
  );
  return { projectDir, rendersDir, isolatedTmp };
}

function waitForFile(filePath: string, timeoutMs = 15_000): Promise<void> {
  if (existsSync(filePath)) return Promise.resolve();
  return new Promise((resolveFile, rejectFile) => {
    const targetName = basename(filePath).toLowerCase();
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      watcher.close();
      if (err) rejectFile(err);
      else resolveFile();
    };
    const timer = setTimeout(() => finish(new Error(`Timed out waiting for ${filePath}`)), timeoutMs);
    const watcher = watch(dirname(filePath), (_ev, name) => {
      if ((!name || String(name).toLowerCase() === targetName) && existsSync(filePath)) finish();
    });
    if (existsSync(filePath)) finish();
  });
}

function waitForExit(proc: ReturnType<typeof spawn>, timeoutMs = 10_000) {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve({ code: proc.exitCode, signal: proc.signalCode });
  }
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, rejectExit) => {
    const timer = setTimeout(() => rejectExit(new Error(`Timed out waiting for pid ${proc.pid}`)), timeoutMs);
    proc.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolveExit({ code, signal });
    });
  });
}

describe("Wave-16 render.mjs chunk-join cleanup and ended() reporting", () => {
  const runChunkJoinCase = async (mode: "rename-fail" | "ffmpeg-fail") => {
    const root = makeTempDir(`studio-w16-${mode}-`);
    const binDir = join(root, "bin");
    mkdirSync(binDir, { recursive: true });
    const { projectDir, rendersDir, isolatedTmp } = createFakeFilm(root);
    const logFile = join(root, "ffmpeg-calls.jsonl");
    writeBinShim(
      binDir,
      "ffmpeg",
      `import { appendFileSync, writeFileSync } from "node:fs";
const out = process.argv.slice(2).at(-1) ?? "";
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ out }) + "\\n");
if (out) writeFileSync(out, "joined-tmp-payload");
process.exit(${mode === "ffmpeg-fail" ? 1 : 0});
`,
    );
    writeBinShim(binDir, "ffprobe", "console.log(30);\n");
    if (mode === "rename-fail") {
      const blockingDir = join(rendersDir, "draft_video.mp4");
      mkdirSync(blockingDir, { recursive: true });
      writeFileSync(join(blockingDir, "occupied.txt"), "locks target path", "utf8");
    }
    const activities: Array<{ surface?: string; say?: string; level?: string; job?: { key?: string; end?: boolean } }> = [];
    const studioServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        if (new URL(req.url).pathname === "/api/activity" && req.method === "POST") {
          activities.push((await req.json()) as (typeof activities)[number]);
          return new Response("ok");
        }
        return new Response("not found", { status: 404 });
      },
    });
    mkdirSync(join(rendersDir, "live"), { recursive: true });
    writeFileSync(
      join(rendersDir, "live/studio.json"),
      JSON.stringify({ port: studioServer.port, pid: process.pid, project: projectDir }),
      "utf8",
    );
    const proc = spawn(process.execPath, [RENDER_SCRIPT, "clip", "--no-gpu-lock"], {
      cwd: projectDir,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        WAVE16_STUB_MODE: "clip",
        LIVE_CHROME_CACHE_DIR: join(root, "chrome-cache"),
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
        TEMP: isolatedTmp,
        TMP: isolatedTmp,
        TMPDIR: isolatedTmp,
      },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (d) => { stdout += String(d); });
    proc.stderr?.on("data", (d) => { stderr += String(d); });
    try {
      const exit = await waitForExit(proc, 18_000);
      const calls = existsSync(logFile)
        ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { out: string })
        : [];
      return { status: exit.code, stdout, stderr, calls, rendersDir, activities };
    } finally {
      try { proc.kill("SIGKILL"); } catch {}
      studioServer.stop(true);
    }
  };

  test("deletes joinedTmp and still calls ended() when renameWithRetrySync fails", async () => {
    const { status, stdout, stderr, calls, rendersDir, activities } = await runChunkJoinCase("rename-fail");
    expect(status).toBe(1);
    expect(calls.length).toBe(1);
    expect(calls[0]!.out.endsWith(".tmp.mp4")).toBe(true);
    expect(existsSync(calls[0]!.out)).toBe(false);
    expect(readdirSync(rendersDir).filter((n) => n.endsWith(".tmp.mp4"))).toEqual([]);
    expect(`${stdout}\n${stderr}`).toContain("ERROR join failed");
    expect(existsSync(join(rendersDir, "draft_video.mp4.render.json"))).toBe(false);
    expect(existsSync(join(rendersDir, "cuts.json"))).toBe(false);
    expect(existsSync(join(rendersDir, "draft_video.srt"))).toBe(false);
    expect(activities.find((a) => a.job?.end === true)).toEqual({
      say: "Render clip failed",
      level: "fail",
      job: { key: "render clip", end: true },
    });
  }, 20_000);

  test("deletes partial joinedTmp, skips evidence writes, and calls ended() when ffmpeg concat fails", async () => {
    const { status, stdout, stderr, calls, rendersDir, activities } = await runChunkJoinCase("ffmpeg-fail");
    expect(status).toBe(1);
    expect(calls.length).toBe(1);
    expect(calls[0]!.out.endsWith(".tmp.mp4")).toBe(true);
    expect(existsSync(calls[0]!.out)).toBe(false);
    expect(readdirSync(rendersDir).filter((n) => n.endsWith(".tmp.mp4"))).toEqual([]);
    expect(`${stdout}\n${stderr}`).toContain("ERROR join failed");
    expect(existsSync(join(rendersDir, "draft_video.mp4.render.json"))).toBe(false);
    expect(existsSync(join(rendersDir, "draft_video.srt"))).toBe(false);
    expect(activities.find((a) => a.job?.end === true)?.level).toBe("fail");
  }, 20_000);
});

describe("Wave-16 render.mjs qc vs --batch Job Object & signal cleanup", () => {
  const setupVsFixture = (prefix: string) => {
    const root = makeTempDir(prefix);
    const binDir = join(root, "bin");
    mkdirSync(binDir, { recursive: true });
    const { projectDir, isolatedTmp } = createFakeFilm(root);
    const refFile = join(projectDir, "ref.mp4");
    writeFileSync(refFile, "fake-ref-video", "utf8");
    const readyFile = join(root, "vs-ready.json");
    const readyTmp = join(root, "vs-ready.json.tmp");
    writeBinShim(
      binDir,
      "ffprobe",
      `import { renameSync, writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(readyTmp)}, JSON.stringify({ shimPid: process.pid }), "utf8");
renameSync(${JSON.stringify(readyTmp)}, ${JSON.stringify(readyFile)});
setInterval(() => {}, 10_000);
`,
    );
    return { root, binDir, projectDir, isolatedTmp, refFile, readyFile };
  };

  test("attaches qc vs --batch child to Windows Job Object so parent kill terminates descendants", async () => {
    if (process.platform !== "win32") return;
    const { binDir, projectDir, isolatedTmp, refFile, readyFile } = setupVsFixture("studio-w16-vs-job-");
    const renderProc = spawn(
      process.execPath,
      [RENDER_SCRIPT, "stills", "--at", "1", "--ref", refFile, "--no-gpu-lock"],
      {
        cwd: projectDir,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          WAVE16_STUB_MODE: "still",
          PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
          TEMP: isolatedTmp,
          TMP: isolatedTmp,
          TMPDIR: isolatedTmp,
        },
      },
    );
    let shimPid = 0;
    try {
      await waitForFile(readyFile, 15_000);
      shimPid = (JSON.parse(readFileSync(readyFile, "utf8")) as { shimPid: number }).shimPid;
      expect(shimPid).toBeGreaterThan(0);
      expect(isPidAlive(shimPid)).toBe(true);
      expect(readdirSync(isolatedTmp).filter((n) => n.startsWith("render-vs-")).length).toBe(1);
      process.kill(renderProc.pid!, "SIGKILL");
      await waitForExit(renderProc, 10_000);
      expect(isPidAlive(shimPid)).toBe(false);
    } finally {
      try { renderProc.kill("SIGKILL"); } catch {}
      if (shimPid > 0) { try { process.kill(shimPid, "SIGKILL"); } catch {} }
    }
  }, 20_000);

  const runVsSignalCase = (sig: "SIGINT" | "SIGTERM") => {
    const { root, binDir, projectDir, isolatedTmp, refFile, readyFile } = setupVsFixture(`studio-w16-vs-${sig.toLowerCase()}-`);
    const probeOut = join(root, "probe.json");
    const preloadPath = join(root, "signal-trigger.mjs");
    writeFileSync(
      preloadPath,
      `import { existsSync, readdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
const readyFile = ${JSON.stringify(readyFile)}, probeOut = ${JSON.stringify(probeOut)}, isolatedTmp = ${JSON.stringify(isolatedTmp)}, sig = ${JSON.stringify(sig)};
let fired = false;
const trigger = () => {
  if (fired || !existsSync(readyFile)) return;
  fired = true;
  watcher.close();
  const { shimPid } = JSON.parse(readFileSync(readyFile, "utf8"));
  let shimAliveBefore = false;
  try { process.kill(shimPid, 0); shimAliveBefore = true; } catch {}
  writeFileSync(probeOut, JSON.stringify({
    shimPid, shimAliveBefore,
    manifestDirsBefore: readdirSync(isolatedTmp).filter((n) => n.startsWith("render-vs-")),
    sigIntListeners: process.listenerCount("SIGINT"),
    sigTermListeners: process.listenerCount("SIGTERM"),
  }), "utf8");
  process.emit(sig, sig);
};
const watcher = watch(dirname(readyFile), (_ev, name) => {
  if (!name || String(name).toLowerCase() === basename(readyFile).toLowerCase()) trigger();
});
watcher.unref();
if (existsSync(readyFile)) trigger();
`,
      "utf8",
    );
    const res = spawnSync(
      process.execPath,
      ["--preload", preloadPath, RENDER_SCRIPT, "stills", "--at", "1", "--ref", refFile, "--no-gpu-lock"],
      {
        cwd: projectDir,
        encoding: "utf8",
        timeout: 20_000,
        env: {
          ...process.env,
          WAVE16_STUB_MODE: "still",
          PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
          TEMP: isolatedTmp,
          TMP: isolatedTmp,
          TMPDIR: isolatedTmp,
        },
      },
    );
    const probe = JSON.parse(readFileSync(probeOut, "utf8")) as {
      shimPid: number;
      shimAliveBefore: boolean;
      manifestDirsBefore: string[];
      sigIntListeners: number;
      sigTermListeners: number;
    };
    return { res, probe, isolatedTmp };
  };

  const assertSignalCase = (sig: "SIGINT" | "SIGTERM", expectedCode: number) => {
    const { res, probe, isolatedTmp } = runVsSignalCase(sig);
    expect(probe.shimAliveBefore).toBe(true);
    expect(probe.manifestDirsBefore.length).toBe(1);
    expect(probe.sigIntListeners).toBeGreaterThanOrEqual(1);
    expect(probe.sigTermListeners).toBeGreaterThanOrEqual(1);
    expect(res.status).toBe(expectedCode);
    expect(isPidAlive(probe.shimPid)).toBe(false);
    expect(readdirSync(isolatedTmp).filter((n) => n.startsWith("render-vs-"))).toEqual([]);
  };

  test("cleans up qc vs child process tree and manifestDir on SIGINT and exits 130", () => {
    assertSignalCase("SIGINT", 130);
  }, 20_000);

  test("cleans up qc vs child process tree and manifestDir on SIGTERM and exits 143", () => {
    assertSignalCase("SIGTERM", 143);
  }, 20_000);
});

describe("Wave-16 app/notes/refs.ts createImageBitmap cleanup", () => {
  type RefsMod = { addRefs: (files: Iterable<File>) => Promise<boolean> };
  type StoreMod = {
    get: () => { composeState: { status: string; compose?: unknown; refs?: Array<{ src: string }> }; status: string };
    set: (patch: Record<string, unknown>) => void;
  };

  async function loadBundledRefs(): Promise<{ refs: RefsMod; store: StoreMod }> {
    const dir = makeTempDir("studio-w16-refs-");
    const wrapperPath = join(dir, "entry.ts");
    writeFileSync(
      wrapperPath,
      `export * as refs from ${JSON.stringify(REFS_MODULE)};\nexport * as store from ${JSON.stringify(join(STUDIO, "app/core/store.ts"))};\n`,
      "utf8",
    );
    const built = await Bun.build({
      entrypoints: [wrapperPath],
      outdir: dir,
      format: "esm",
      target: "browser",
      plugins: [
        {
          name: "w16-refs-stubs",
          setup(build) {
            const stub = (filter: RegExp, ns: string, contents: string) => {
              build.onResolve({ filter }, (a) => ({ path: a.path, namespace: ns }));
              build.onLoad({ filter: /.*/, namespace: ns }, () => ({ contents, loader: "js" }));
            };
            stub(/\?worker$/, "w", "export default class StubWorker {};");
            stub(/\?(?:worker&url|url)$/, "u", "export default 'blob:stub';");
            stub(/^film\/(edit|scene)$/, "f", "export const EDIT = { end: 10, beats: {} }; export const SCENES = {};");
          },
        },
      ],
    });
    if (!built.success) throw new AggregateError(built.logs, "could not bundle refs.ts");
    const outFile = built.outputs.find((o) => o.kind === "entry-point")!.path;
    return (await import(pathToFileURL(outFile).href)) as { refs: RefsMod; store: StoreMod };
  }

  function installDomStubs(drawMode: "throw-null-ctx" | "throw-first-then-ok") {
    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, PropertyDescriptor | undefined>();
    const setGlobal = (key: string, val: unknown) => {
      saved.set(key, Object.getOwnPropertyDescriptor(g, key));
      Object.defineProperty(g, key, { value: val, configurable: true, writable: true });
    };
    const makeStorage = () => {
      const m = new Map<string, string>();
      return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
    };
    const bitmaps: Array<{ name: string; closed: number }> = [];
    let drawAttempt = 0;
    const noopEv = { addEventListener() {}, removeEventListener() {} };
    setGlobal("window", g);
    setGlobal("localStorage", makeStorage());
    setGlobal("sessionStorage", makeStorage());
    setGlobal("location", new URL("http://localhost:4173/"));
    setGlobal("matchMedia", () => ({ matches: false, ...noopEv }));
    setGlobal("createImageBitmap", async (file: File) => {
      const tracker = { name: file.name, closed: 0 };
      bitmaps.push(tracker);
      return { width: 64, height: 48, close() { tracker.closed += 1; } };
    });
    setGlobal("document", {
      ...noopEv,
      documentElement: { style: { setProperty() {} } },
      createElement(tag: string) {
        if (tag !== "canvas") return { style: {} };
        return {
          width: 0,
          height: 0,
          getContext() {
            drawAttempt += 1;
            if (drawMode === "throw-null-ctx") return null;
            return {
              fillStyle: "",
              fillRect() {},
              drawImage() { if (drawAttempt === 1) throw new Error("simulated drawImage OOM"); },
            };
          },
          toDataURL: () => "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
        };
      },
    });
    return {
      bitmaps,
      restore() {
        for (const [key, desc] of saved) {
          if (desc) Object.defineProperty(g, key, desc);
          else delete g[key];
        }
      },
    };
  }

  test("closes ImageBitmap in finally when toJpeg throws and keeps valid subsequent images", async () => {
    const domNull = installDomStubs("throw-null-ctx");
    try {
      const { refs, store } = await loadBundledRefs();
      store.set({ composeState: { status: "create-editing", compose: { kind: "new" }, refs: [] } });
      expect(await refs.addRefs([new File(["x"], "broken.png", { type: "image/png" })])).toBe(true);
      expect(domNull.bitmaps).toEqual([{ name: "broken.png", closed: 1 }]);
      expect(store.get().composeState.refs).toEqual([]);
      expect(store.get().status).toContain("broken.png");
    } finally { domNull.restore(); }

    const domMixed = installDomStubs("throw-first-then-ok");
    try {
      const { refs, store } = await loadBundledRefs();
      store.set({ composeState: { status: "create-editing", compose: { kind: "new-2" }, refs: [] } });
      expect(await refs.addRefs([new File(["a"], "oom.png", { type: "image/png" }), new File(["b"], "good.png", { type: "image/png" })])).toBe(true);
      expect(domMixed.bitmaps).toEqual([{ name: "oom.png", closed: 1 }, { name: "good.png", closed: 1 }]);
      expect(store.get().composeState.refs?.length).toBe(1);
      expect(store.get().composeState.refs?.[0]?.src).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==");
    } finally { domMixed.restore(); }
  }, 20_000);
});
