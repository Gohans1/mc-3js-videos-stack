import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { acquireChromeProfile, DEFAULT_GPU_DISK_CACHE_SIZE_KB, defaultChromeCacheRoot, pruneOverflowChromeSlots } from "../src/chrome-profile.mjs";
import { STUDIO } from "../src/film.mjs";
import { acquireGpuRenderLock, createAsyncVramSampler, DEFAULT_TIMEOUT_MS, isPidAlive, resolveGpuLockTimeoutMs } from "../src/gpu-lock.mjs";
import { attachChildToKillOnExit, createKillOnCloseJob } from "../src/kill-process.mjs";
import { computeRenderBuildInputs, hashDirectoryTree, pruneRenderCache, walkTransitiveStudioImports } from "../src/render-cache.mjs";
import { checkWatchdogQuiet, createProgressHeartbeat, HEARTBEAT_QUIET_TIMEOUT_MS, PRE_HEARTBEAT_TIMEOUT_MS } from "../src/render-health.mjs";

const RENDER_CLI = join(STUDIO, "render.mjs");
const VAULT_CHROME = resolve(STUDIO, "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe");

const mkSwiftFilm = (prefix: string, sceneCode: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
  writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
  writeFileSync(join(dir, "src/scene.ts"), sceneCode);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }));
  return dir;
};

const safeRm = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {}
};

const waitForExit = (proc: ReturnType<typeof spawn>, timeoutMs = 8000) =>
  new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, rejectExit) => {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      resolveExit({ code: proc.exitCode, signal: proc.signalCode });
      return;
    }
    const timer = setTimeout(() => {
      rejectExit(new Error(`Timed out waiting for pid ${proc.pid} to exit`));
    }, timeoutMs);
    proc.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolveExit({ code, signal });
    });
  });

const waitForFirstLine = (proc: ReturnType<typeof spawn>, timeoutMs = 8000) =>
  new Promise<string>((resolveLine, rejectLine) => {
    let buf = "";
    const timer = setTimeout(() => rejectLine(new Error("Timed out waiting for child stdout")), timeoutMs);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        clearTimeout(timer);
        proc.stdout?.off("data", onData);
        resolveLine(buf.slice(0, nl).trim());
      }
    };
    proc.stdout?.on("data", onData);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      rejectLine(new Error(`Child exited before output (${code})`));
    });
  });

describe("Windows Job Object process containment", () => {
  test("createKillOnCloseJob terminates an assigned child immediately when the job handle closes", async () => {
    if (process.platform !== "win32") return;
    const job = createKillOnCloseJob();
    expect(job).not.toBeNull();
    const child = spawn(
      process.execPath,
      ["-e", "console.log('ready'); setInterval(() => {}, 10000);"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      expect(await waitForFirstLine(child)).toBe("ready");
      expect(child.pid).toBeGreaterThan(0);
      expect(job!.assign(child.pid!)).toBe(true);
      expect(isPidAlive(child.pid!)).toBe(true);
      job!.close();
      await waitForExit(child, 5000);
      expect(isPidAlive(child.pid!)).toBe(false);
    } finally {
      job?.close();
      try {
        child.kill();
      } catch {}
    }
  }, 15_000);

  test("attachChildToKillOnExit kills grandchild automatically when parent is hard-killed", async () => {
    if (process.platform !== "win32") return;
    const killMod = join(STUDIO, "src/kill-process.mjs").replaceAll("\\", "/");
    const parentScript = `
      import { spawn } from "node:child_process";
      import { attachChildToKillOnExit } from ${JSON.stringify(killMod)};
      const gc = spawn(process.execPath, ["-e", "console.log('gc-ready'); setInterval(() => {}, 10000);"], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      const ok = attachChildToKillOnExit(gc.pid);
      gc.stdout.once("data", () => {
        console.log(JSON.stringify({ ok, gcPid: gc.pid }));
      });
      setInterval(() => {}, 10000);
    `;
    const parent = spawn(process.execPath, ["-e", parentScript], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stderrClosed = new Promise<void>((resolveClose) => {
      parent.stderr?.once("close", () => resolveClose());
    });
    let gcPid = 0;
    try {
      const line = await waitForFirstLine(parent);
      const parsed = JSON.parse(line) as { ok: boolean; gcPid: number };
      expect(parsed.ok).toBe(true);
      gcPid = parsed.gcPid;
      expect(isPidAlive(gcPid)).toBe(true);
      process.kill(parent.pid!, "SIGKILL");
      await Promise.all([waitForExit(parent, 5000), stderrClosed]);
      expect(isPidAlive(gcPid)).toBe(false);
    } finally {
      try {
        parent.kill("SIGKILL");
      } catch {}
      if (gcPid > 0) {
        try {
          process.kill(gcPid, "SIGKILL");
        } catch {}
      }
    }
  }, 15_000);

  test("attachChildToKillOnExit rejects invalid PIDs safely", () => {
    expect(attachChildToKillOnExit(0)).toBe(false);
    expect(attachChildToKillOnExit(-5)).toBe(false);
    expect(attachChildToKillOnExit(Number.NaN)).toBe(false);
  });
});

describe("Transitive render-cache graph, orphan sweep & noSound hash invariance", () => {
  test("computeRenderBuildInputs has 0 missing transitive dependencies from render entries", () => {
    const inputs = new Set(
      computeRenderBuildInputs(STUDIO).map((p) => relative(STUDIO, p).replaceAll("\\", "/")),
    );
    const walked = walkTransitiveStudioImports(STUDIO, [
      join(STUDIO, "render/page.ts"),
      join(STUDIO, "render/asset-preview.ts"),
      join(STUDIO, "render/spatial-samples.ts"),
      join(STUDIO, "src/vite_film.mjs"),
    ]).map((p) => relative(STUDIO, p).replaceAll("\\", "/"));

    const missing = walked.filter((rel) => !inputs.has(rel));
    expect(missing).toEqual([]);
    for (const previouslyMissed of [
      "src/camera-clock.mjs",
      "src/linkage.mjs",
      "src/timing-effects.mjs",
      "src/timing.mjs",
      "src/velocity.mjs",
      "src/bisect.mjs",
      "src/merge-edits.mjs",
      "src/main-track.mjs",
      "src/speed-curve.mjs",
      "src/scopes-math.ts",
      "src/camera-speed.mjs",
    ]) {
      expect(inputs.has(previouslyMissed)).toBe(true);
    }
    expect(inputs.has("src/api.mjs")).toBe(false);
    expect(inputs.has("src/live.mjs")).toBe(false);
  });

  test("pruneRenderCache sweeps dead-PID .vite/live-studio-render-* and .tmp-* orphan dirs", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-cache-sweep-"));
    try {
      const viteDir = join(dir, "node_modules/.vite");
      const cacheRoot = join(viteDir, "live-studio-render-cache");
      const deadOrphan = join(viteDir, "live-studio-render-999991");
      const liveOrphan = join(viteDir, `live-studio-render-${process.pid}`);
      const deadTmp = join(cacheRoot, ".tmp-abc123-999992");
      const liveTmp = join(cacheRoot, `.tmp-abc123-${process.pid}`);
      mkdirSync(deadOrphan, { recursive: true });
      mkdirSync(liveOrphan, { recursive: true });
      mkdirSync(deadTmp, { recursive: true });
      mkdirSync(liveTmp, { recursive: true });

      const removed = pruneRenderCache(cacheRoot, {
        isAlive: (pid) => pid === process.pid,
      });
      expect(removed).toContain("live-studio-render-999991");
      expect(removed).toContain(".tmp-abc123-999992");
      expect(existsSync(deadOrphan)).toBe(false);
      expect(existsSync(deadTmp)).toBe(false);
      expect(existsSync(liveOrphan)).toBe(true);
      expect(existsSync(liveTmp)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("hashDirectoryTree skips audio.json when noSound excludes it so SFX edits keep identical hash", () => {
    const dir = mkdtempSync(join(tmpdir(), "nosound-hash-"));
    try {
      const srcDir = join(dir, "src");
      mkdirSync(srcDir, { recursive: true });
      const scenePath = join(srcDir, "scene.ts");
      const audioPath = join(srcDir, "audio.json");
      writeFileSync(scenePath, "export const DURATION = 2;\n");
      writeFileSync(audioPath, JSON.stringify({ bed: "rain.wav", cues: [] }));

      const digest = (skip: string[] | null) => {
        const h = createHash("sha256");
        hashDirectoryTree(h, srcDir, { hashContents: true, skipPaths: skip });
        return h.digest("hex");
      };

      const hSkipBefore = digest([audioPath]);
      const hAllBefore = digest(null);

      writeFileSync(audioPath, JSON.stringify({ bed: "wind.wav", cues: [{ at: 1, sfx: "boom" }] }));
      expect(digest([audioPath])).toBe(hSkipBefore);
      expect(digest(null)).not.toBe(hAllBefore);

      writeFileSync(scenePath, "export const DURATION = 3;\n");
      expect(digest([audioPath])).not.toBe(hSkipBefore);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Watchdog timing, async VRAM sampler, gpu-lock heartbeat & shared Chrome profile pool", () => {
  test("checkWatchdogQuiet and createProgressHeartbeat require real forward progress instead of blind timers", () => {
    expect(PRE_HEARTBEAT_TIMEOUT_MS).toBe(300_000);
    expect(HEARTBEAT_QUIET_TIMEOUT_MS).toBe(240_000);
    expect(checkWatchdogQuiet({ lastAlive: null, quietMs: 299_000 })).toBeNull();
    expect(checkWatchdogQuiet({ lastAlive: null, quietMs: 301_000 })?.label).toBe("5 minutes");
    expect(checkWatchdogQuiet({ lastAlive: 1000, quietMs: 239_000 })).toBeNull();
    expect(checkWatchdogQuiet({ lastAlive: 1000, quietMs: 241_000 })?.label).toBe("4 minutes");

    let clock = 0;
    const sent: string[] = [];
    const beat = createProgressHeartbeat({ minIntervalMs: 5000, now: () => clock, send: (t) => sent.push(t) });
    clock = 310_000;
    expect(sent).toEqual([]);
    expect(checkWatchdogQuiet({ lastAlive: null, quietMs: clock })?.label).toBe("5 minutes");

    expect(beat("still_1")).toBe(true);
    clock += 1000;
    expect(beat("still_2")).toBe(false);
    clock += 4500;
    expect(beat("still_3")).toBe(true);
    expect(sent).toEqual(["still_1", "still_3"]);
  });

  test("gpu-lock defaults to 90 min, honors --minutes / LIVE_GPU_LOCK_TIMEOUT_MS, and updates heartbeatAt", async () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(90 * 60_000);
    expect(resolveGpuLockTimeoutMs({ minutes: 45, env: {} })).toBe(45 * 60_000);
    expect(resolveGpuLockTimeoutMs({ minutes: 45, env: { LIVE_GPU_LOCK_TIMEOUT_MS: "75000" } })).toBe(
      75_000,
    );
    expect(resolveGpuLockTimeoutMs({ env: {} })).toBe(DEFAULT_TIMEOUT_MS);

    const dir = mkdtempSync(join(tmpdir(), "gpu-lock-hb-"));
    try {
      const lockPath = join(dir, "gpu.lock");
      let clock = 1_700_000_000_000;
      const lock = await acquireGpuRenderLock({
        lockPath,
        film: "hb-test",
        what: "final",
        now: () => clock,
      });
      const initial = JSON.parse(readFileSync(lockPath, "utf8"));
      expect(initial.heartbeatAt).toBe(clock);

      clock += 30_000;
      expect(lock.touch()).toBe(true);
      const updated = JSON.parse(readFileSync(lockPath, "utf8"));
      expect(updated.heartbeatAt).toBe(clock);
      expect(updated.token).toBe(initial.token);

      lock.release();
      expect(lock.touch()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("createAsyncVramSampler is non-blocking and coalesces concurrent in-flight probes", async () => {
    let calls = 0;
    let resolveProbe: ((v: { totalMb: number; usedMb: number; freeMb: number }) => void) | null = null;
    const sampler = createAsyncVramSampler({
      enabled: true,
      minIntervalMs: 5000,
      query: () => {
        calls++;
        return new Promise((res) => {
          resolveProbe = res;
        });
      },
    });

    expect(sampler.trigger(true)).toBeNull();
    expect(sampler.isSampling()).toBe(true);
    expect(sampler.trigger(true)).toBeNull();
    expect(calls).toBe(1);

    const pending = sampler.sampleNow();
    expect(calls).toBe(1);
    resolveProbe!({ totalMb: 6144, usedMb: 3200, freeMb: 2944 });
    expect(await pending).toBe(2944);
    expect(sampler.isSampling()).toBe(false);
    expect(sampler.snapshot()).toEqual({ totalMb: 6144, peakUsedMb: 3200, freeMb: 2944 });
  });

  test("shared Chrome profile pool defaults to bounded shared cache, 128 MB GPU cache cap, and prunes overflow slots", () => {
    expect(DEFAULT_GPU_DISK_CACHE_SIZE_KB).toBe(131072);
    expect(defaultChromeCacheRoot({})).toContain("live-studio-chrome-cache");
    expect(defaultChromeCacheRoot({ LIVE_CHROME_SWIFTSHADER: "1" })).not.toBe(defaultChromeCacheRoot({}));
    const customDir = mkdtempSync(join(tmpdir(), "chrome-shared-pool-"));
    try {
      expect(defaultChromeCacheRoot({ LIVE_CHROME_CACHE_DIR: customDir })).toBe(customDir);
      const s0 = acquireChromeProfile(null, { cacheRoot: customDir });
      const s1 = acquireChromeProfile(null, { cacheRoot: customDir });
      const s2 = acquireChromeProfile(null, { cacheRoot: customDir });
      expect([s0.slot, s1.slot, s2.slot]).toEqual([0, 1, 2]);
      expect(existsSync(s2.dir)).toBe(true);

      const orphanSlot3 = join(customDir, "slot-3");
      mkdirSync(orphanSlot3, { recursive: true });
      writeFileSync(join(orphanSlot3, "stale.bin"), "orphan");

      s2.release();
      expect(existsSync(s2.dir)).toBe(false);
      expect(existsSync(orphanSlot3)).toBe(false);
      expect(existsSync(s0.dir)).toBe(true);
      expect(existsSync(s1.dir)).toBe(true);

      const orphanSlot4 = join(customDir, "slot-4");
      mkdirSync(orphanSlot4, { recursive: true });
      expect(pruneOverflowChromeSlots(customDir)).toEqual(["slot-4"]);
      expect(existsSync(orphanSlot4)).toBe(false);

      s0.release();
      s1.release();
      expect(existsSync(s0.dir)).toBe(true);
      expect(existsSync(s1.dir)).toBe(true);
    } finally {
      rmSync(customDir, { recursive: true, force: true });
    }
  });
});

describe("Single-context seen.ts & direct cache staging under SwiftShader", () => {
  test("render.mjs --check seen reuses tools.renderer without spawning a 2nd WebGLRenderer and restores renderer state", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkSwiftFilm(
      "seen-single-ctx-",
      `import * as THREE from "three";
export const DURATION = 1;
export const SHOTS_OUT = [{ t: 0 }];
export function buildScene(canvas, W, H, _draft, log) {
  const aliveTags = [];
  const origFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = typeof input === "string" ? input : input?.url ?? "";
    if (u.endsWith("/alive")) aliveTags.push(String(init?.body ?? ""));
    return origFetch(input, init);
  };
  const r = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  r.setSize(W, H, false);
  r.shadowMap.enabled = true;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.autoClear = false;
  r.setClearColor(0x123456, 0.75);
  r.setScissorTest(true);
  let rtPassCount = 0;
  const origRender = r.render.bind(r);
  r.render = (...args) => {
    if (r.getRenderTarget() !== null) rtPassCount++;
    return origRender(...args);
  };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  camera.position.set(0, 1, 5);
  camera.lookAt(0, 1, 0);
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.5, 1.5),
    new THREE.MeshBasicMaterial({ color: 0xdd5522 }),
  );
  box.position.set(0, 1, 0);
  scene.add(box);
  const draw = () => {
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    r.setScissorTest(false);
    r.clear();
    origRender(scene, camera);
    r.setScissorTest(true);
    const col = new THREE.Color();
    r.getClearColor(col);
    if (rtPassCount > 0) {
      if (
        r.getRenderTarget() !== null ||
        r.shadowMap.enabled !== true ||
        r.toneMapping !== THREE.ACESFilmicToneMapping ||
        r.autoClear !== false ||
        Math.abs(r.getClearAlpha() - 0.75) > 0.01 ||
        col.getHex() !== 0x123456 ||
        r.getScissorTest() !== true
      ) {
        throw new Error("Renderer state corrupted after seen pass");
      }
      log("SINGLE_CTX_SEEN_OK:" + rtPassCount);
      log("ALIVE_TAGS:" + JSON.stringify(aliveTags));
    }
  };
  draw.tools = { scene, camera, renderer: r, objects: [[box, "hero"]] };
  return draw;
}
`,
    );
    const sharedCache = join(dir, ".shared-chrome-cache");
    try {
      const res = spawnSync(
        "bun",
        [RENDER_CLI, "stills", "--at", "0.5,0.8", "--check", "seen:hero,0.1,0.2", "--retries", "0"],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 60_000,
          env: {
            ...process.env,
            LIVE_PROJECT: dir,
            LIVE_CHROME_SWIFTSHADER: "1",
            LIVE_CHROME_CACHE_DIR: sharedCache,
            LIVE_GPU_LOCK_TIMEOUT_MS: "60000",
          },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(0);
      expect(res.stderr).not.toMatch(/LIVE_CHROME_CACHE_DIR|LIVE_GPU_LOCK_TIMEOUT_MS/);
      expect(res.stdout).toContain("always in view");
      expect(res.stdout).toContain("SINGLE_CTX_SEEN_OK:");
      expect(res.stdout).toMatch(/ALIVE_TAGS:\[.*"15".*\]/);
      expect(res.stdout).not.toContain('"tick"');
      expect(res.stdout).not.toContain('"boot"');
      expect(existsSync(join(dir, "renders/still_0.5s.jpg"))).toBe(true);
      expect(existsSync(join(dir, "renders/still_0.8s.jpg"))).toBe(true);
      expect(existsSync(join(dir, "renders/.chrome-cache"))).toBe(false);
      expect(existsSync(join(sharedCache, "slot-0"))).toBe(true);
      const viteDir = join(dir, "node_modules/.vite");
      const viteEntries = existsSync(viteDir) ? readdirSync(viteDir) : [];
      expect(viteEntries.some((name) => name.startsWith("live-studio-render-cache"))).toBe(true);
      expect(viteEntries.some((name) => /^live-studio-render-\d+$/.test(name))).toBe(false);
    } finally {
      safeRm(dir);
    }
  }, 75_000);

  test("hung async buildScene emits zero blind /alive heartbeats", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkSwiftFilm(
      "hung-async-alive-",
      `export const DURATION = 1;
export const SHOTS_OUT = [{ t: 0 }];
export async function buildScene(_c, _w, _h, _d, log) {
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = typeof input === "string" ? input : input?.url ?? "";
    if (u.endsWith("/alive")) log("BLIND_ALIVE:" + String(init?.body ?? ""));
    return orig(input, init);
  };
  await new Promise(() => {});
}`,
    );
    try {
      const res = spawnSync("bun", [RENDER_CLI, "stills", "--at", "0.5", "--minutes", "0.05", "--retries", "0", "--fresh-cache"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
      });
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stderr).toContain("--minutes");
      expect(res.stdout).not.toContain("BLIND_ALIVE:");
    } finally {
      safeRm(dir);
    }
  }, 45_000);
});
