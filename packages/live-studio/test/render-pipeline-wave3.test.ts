import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { STUDIO } from "../src/film.mjs";
import { buildPageConfig, checkWorkKey, pendingWorkFlags } from "../src/render-state.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const RENDER_CLI = join(STUDIO, "render.mjs");
const VAULT_CHROME = resolve(
  STUDIO,
  "../../vault/tools/chrome-headless-shell/chrome-headless-shell.exe",
);

const safeRm = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {}
};

async function openWave3Page() {
  const entry = join(import.meta.dir, "gpu/wave3-webgl.tsx");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave3-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave3-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave3-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave3-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave3-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], voice: {}, text: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave3-stub" }, () => ({
            contents:
              "export const DURATION = 10; export const SHOTS = [{ t: 0, name: 's0' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave3BuildScene(...args);",
            loader: "js",
          }));
        },
      },
    ],
  });
  if (!built.success) throw new AggregateError(built.logs, `could not bundle ${entry}`);
  const files = new Map(built.outputs.map((o) => [o.path.replace(/^\.\//, "/"), o]));
  const entryJs = built.outputs.find((o) => o.kind === "entry-point")!.path.replace(/^\.\//, "/");
  const server = Bun.serve({
    port: 0,
    fetch: (req) => {
      const file = files.get(new URL(req.url).pathname);
      if (file) return new Response(file);
      return new Response(`<!doctype html><script type="module" src="${entryJs}"></script>`, {
        headers: { "content-type": "text/html" },
      });
    },
  });
  const view = await createSwiftShaderWebView({ webgl: true });
  try {
    await view.navigate(server.url.href);
  } catch (err) {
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

describe("render-state pageConfig filtering across recycles and retries", () => {
  test("filters completed finalPops, checks (preserving duplicate check names with distinct args), stills, and chunks", () => {
    const cfg = {
      W: 1920,
      H: 1080,
      finalPops: true,
      checks: [
        ["order", ["", 0, 60]],
        ["motion", ["handR", 1, 2]],
        ["motion", ["handL", 3, 4]],
        ["lighting", ["", 0, 60]],
      ],
      stills: [
        { name: "still_1s.jpg", frame: 30 },
        { name: "still_2s.jpg", frame: 60 },
      ],
      clip: { chunk: 30, only: [0, 1, 2], samples: 8 },
    };

    const initial = buildPageConfig(cfg, { encoder: "auto" });
    expect(initial.finalPops).toBe(true);
    expect(initial.checks.length).toBe(4);
    expect(initial.stills.length).toBe(2);
    expect(initial.clip?.only).toEqual([0, 1, 2]);
    expect(pendingWorkFlags(initial)).toEqual({ orderPending: true, finalPopsPending: true });

    const afterChunk0 = buildPageConfig(cfg, {
      encoder: "sw",
      renderedNow: new Set([0]),
      finalPopsDone: true,
      checksDone: new Set([
        checkWorkKey("order", ["", 0, 60]),
        checkWorkKey("motion", ["handR", 1, 2]),
      ]),
      stillsDone: new Set(["still_1s.jpg"]),
    });

    expect(afterChunk0.encoder).toBe("sw");
    expect(afterChunk0.finalPops).toBe(false);
    expect(afterChunk0.checks).toEqual([
      ["motion", ["handL", 3, 4]],
      ["lighting", ["", 0, 60]],
    ]);
    expect(afterChunk0.stills).toEqual([{ name: "still_2s.jpg", frame: 60 }]);
    expect(afterChunk0.clip?.only).toEqual([1, 2]);
    expect(pendingWorkFlags(afterChunk0)).toEqual({ orderPending: false, finalPopsPending: false });
  });

  test("a draft's own lens pass runs once across recycles", () => {
    const cfg = { draftLens: true };
    expect(buildPageConfig(cfg, { encoder: "auto" }).draftLens).toBe(true);
    expect(buildPageConfig(cfg, { encoder: "auto", draftLensDone: true }).draftLens).toBe(false);
  });

  test("a retry is told a draft's lens pass started and never ended, until that has been said", () => {
    const after = (state: { draftLensDone?: boolean; draftLensEnded?: boolean }) =>
      buildPageConfig({ draftLens: true }, { encoder: "auto", ...state }).draftLensCut;
    expect(after({})).toBe(false);
    expect(after({ draftLensDone: true })).toBe(true);
    expect(after({ draftLensDone: true, draftLensEnded: true })).toBe(false);
  });

  test("inter-chunk Chrome recycle omits completed checks and stills on recycled launch in SwiftShader Chrome", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "wave3-recycle-filter-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "lab"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 35 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        "export const DURATION = 35; export const SHOTS_OUT = [{ t: 0 }]; export function buildScene() { return () => {}; }\n",
      );
      writeFileSync(
        join(dir, "lab/recycle.ts"),
        `import { config, done, log, post, still } from "live-studio/lab";
(async () => {
  const cfg = await config();
  await log("RECYCLE_CFG:" + JSON.stringify({
    checks: cfg.checks.length,
    stills: cfg.stills.length,
    unchanged: cfg.clip?.unchanged ?? [],
  }));
  for (const [name, args] of cfg.checks) {
    await post("/work-done", JSON.stringify({ kind: "check", key: JSON.stringify([name, args]), name }));
  }
  for (const s of cfg.stills) {
    const c = document.createElement("canvas");
    c.width = c.height = 4;
    await still(s.name, c, 0.9);
  }
  const todo = [0, 1].filter((i) => !(cfg.clip?.unchanged ?? []).includes(i));
  const idx = todo[0];
  const res = await post("/chunk/" + idx, new Uint8Array([0, 0, 0, 1]));
  if (res.headers.get("x-recycle-chrome") === "1" && todo.length > 1) {
    await post("/recycle", "2");
  } else {
    await done(2);
  }
})();
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }),
      );

      const res = spawnSync(
        "bun",
        [
          RENDER_CLI,
          "all",
          "--entry",
          "lab/recycle.ts",
          "--at",
          "0.5",
          "--check",
          "onceOnly",
          "--fresh-chrome-per-chunk",
          "--retries",
          "0",
          "--fresh-cache",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        },
      );
      const cfgs = [...res.stdout.matchAll(/RECYCLE_CFG:(\{[^\n]+\})/g)].map((m) =>
        JSON.parse(m[1]!),
      );
      expect(cfgs, res.stdout + res.stderr).toEqual([
        { checks: 1, stills: 1, unchanged: [] },
        { checks: 0, stills: 0, unchanged: [0] },
      ]);
      expect(res.stdout).toContain("recycling headless Chrome between chunks");
    } finally {
      safeRm(dir);
    }
  }, 60_000);

  test("final --check-pops retry after transient GPU loss skips completed finalPops in SwiftShader Chrome", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "wave3-final-pops-retry-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.2 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        `import * as THREE from "three";
export const DURATION = 0.2;
export const SHOTS_OUT = [{ t: 0 }];
export async function buildScene(canvas, W, H, _draft, log) {
  const cfg = await (await fetch("/config")).json();
  log("FINAL_CFG:" + JSON.stringify({ finalPops: cfg.finalPops }));
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  camera.position.z = 5;
  const draw = (_t, opts) => {
    if (opts?.pictureVisible === false) return;
    ctx.fillStyle = "#224466";
    ctx.fillRect(0, 0, W, H);
    if (cfg.finalPops) {
      throw new Error("CONTEXT_LOST: simulated GPU loss after finalPops completed");
    }
  };
  draw.tools = { scene, camera };
  return draw;
}
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }),
      );

      const res = spawnSync(
        "bun",
        [
          RENDER_CLI,
          "final",
          "--check-pops",
          "--samples",
          "1",
          "--res",
          "1080",
          "--retries",
          "1",
          "--encoder",
          "sw",
          "--fresh-cache",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 75_000,
          env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(0);
      const popsRuns = res.stdout.match(/final: checking the whole film for pops/g) ?? [];
      expect(popsRuns.length).toBe(1);
      expect(res.stdout).toContain('FINAL_CFG:{"finalPops":true}');
      expect(res.stdout).toContain('FINAL_CFG:{"finalPops":false}');
      expect(existsSync(join(dir, "renders/final_video.mp4"))).toBe(true);
    } finally {
      safeRm(dir);
    }
  }, 90_000);

  test("retry after transient GPU context loss skips already-completed checks and stills in SwiftShader Chrome", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "wave3-retry-skip-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 0.2 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        `export const DURATION = 0.2;
export const SHOTS_OUT = [{ t: 0 }];
export async function buildScene(canvas, W, H, _draft, log) {
  const cfg = await (await fetch("/config")).json();
  log("LAUNCH_CFG:" + JSON.stringify({ checks: cfg.checks.length, stills: cfg.stills.length }));
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  let frames = 0;
  const draw = () => {
    frames++;
    ctx.fillStyle = "#336699";
    ctx.fillRect(0, 0, W, H);
    if (cfg.stills.length > 0 && frames > 1) {
      throw new Error("CONTEXT_LOST: simulated transient GPU loss after still");
    }
  };
  draw.checks = {
    onceOnly: () => {
      log("CHECK_RAN_ONCE");
      return ["onceOnly ok"];
    },
  };
  return draw;
}
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }),
      );

      const res = spawnSync(
        "bun",
        [RENDER_CLI, "all", "--at", "0.1", "--check", "onceOnly", "--retries", "1", "--encoder", "sw", "--fresh-cache"],
        {
          cwd: dir,
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
        },
      );
      expect(res.status, res.stdout + res.stderr).toBe(0);
      const checkRuns = res.stdout.match(/CHECK_RAN_ONCE/g) ?? [];
      expect(checkRuns.length).toBe(1);
      expect(res.stdout).toContain('LAUNCH_CFG:{"checks":1,"stills":1}');
      expect(res.stdout).toContain('LAUNCH_CFG:{"checks":0,"stills":0}');
      expect(existsSync(join(dir, "renders/still_0.1s.jpg"))).toBe(true);
      expect(existsSync(join(dir, "renders/draft_video.mp4"))).toBe(true);
    } finally {
      safeRm(dir);
    }
  }, 75_000);
});

describe("WebGL context lifecycle in SwiftShader WebView (Bug 1 & Bug 3)", () => {
  test("disposeFinal replaces lost canvas for 2nd WebGLRenderer build and disposes cancelled mid-build renderers", async () => {
    const page = await openWave3Page();
    try {
      const result = await page.run<{
        firstReady: boolean;
        afterFirstDispose: {
          idle: boolean;
          oldContextLost: boolean;
          canvasReplaced: boolean;
          sameHost: boolean;
          hidden: boolean;
        };
        secondReady: boolean;
        raceResult: {
          wasBuilding: boolean;
          afterCancelCanvasSwapped: boolean;
          p1Cancelled: boolean;
          staleSpies: { draw: number; composer: number; post: number; renderer: number };
          staleContextLost: boolean;
          freshStored: boolean;
          freshAlive: boolean;
          loadingCleared: boolean;
        };
      }>("testFinalToggleAndMidBuildRace()");

      expect(result.firstReady).toBe(true);
      expect(result.afterFirstDispose).toEqual({
        idle: true,
        oldContextLost: true,
        canvasReplaced: true,
        sameHost: true,
        hidden: true,
      });
      expect(result.secondReady).toBe(true);
      expect(result.raceResult).toEqual({
        wasBuilding: true,
        afterCancelCanvasSwapped: true,
        p1Cancelled: true,
        staleSpies: { draw: 1, composer: 1, post: 1, renderer: 1 },
        staleContextLost: true,
        freshStored: true,
        freshAlive: true,
        loadingCleared: true,
      });
    } finally {
      page.close();
    }
  }, 45_000);

  test("OpenFilmPreview reuses one WebGLRenderer across props edits and releases contexts across 20 mounts without evicting main viewport", async () => {
    const page = await openWave3Page();
    try {
      const result = await page.run<{
        sameCanvasAcrossProps: boolean;
        releasedAfterUnmount: boolean;
        cyclesPassed: number;
        mainViewportAlive: boolean;
      }>("testOpenFilmPreviewContextLifecycle()");

      expect(result).toEqual({
        sameCanvasAcrossProps: true,
        releasedAfterUnmount: true,
        cyclesPassed: 20,
        mainViewportAlive: true,
      });
    } finally {
      page.close();
    }
  }, 45_000);
});
