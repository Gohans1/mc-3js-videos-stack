import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { STUDIO } from "../src/film.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";
import { tinyMp4 } from "./helpers/tiny-mp4.mjs";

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

async function openWave5BrowserPage() {
  const entry = join(import.meta.dir, "gpu/wave5-browser.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    plugins: [
      {
        name: "wave5-film-stubs",
        setup(build) {
          build.onResolve({ filter: /\?(?:worker&)?url$/ }, (args) => ({
            path: args.path,
            namespace: "wave5-url",
          }));
          build.onLoad({ filter: /.*/, namespace: "wave5-url" }, () => ({
            contents: 'export default "data:text/javascript,";',
            loader: "js",
          }));
          build.onResolve({ filter: /^film\/(scene|edit)$/ }, (args) => ({
            path: args.path,
            namespace: "wave5-stub",
          }));
          build.onLoad({ filter: /^film\/edit$/, namespace: "wave5-stub" }, () => ({
            contents:
              "export const EDIT = { cam: [], voice: {}, text: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
            loader: "js",
          }));
          build.onLoad({ filter: /^film\/scene$/, namespace: "wave5-stub" }, () => ({
            contents:
              "export const DURATION = 10; export const SHOTS = [{ t: 0, name: 's0' }]; export const SHOTS_OUT = SHOTS; export const applyEdit = () => {}; export const buildScene = (...args) => window.__wave5BuildScene(...args);",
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

describe("Wave-5 /done and /recycle race with immediate window.close() (#167-1)", () => {
  test("POST /done followed immediately by window.close() exits 0 cleanly under --retries 0", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "wave5-done-close-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "lab"), { recursive: true });
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
      writeFileSync(join(dir, "src/edit.ts"), 'export { EDIT } from "live-studio/edit";\n');
      writeFileSync(
        join(dir, "src/scene.ts"),
        "export const DURATION = 1; export const SHOTS_OUT = [{ t: 0 }]; export function buildScene() { return () => {}; }\n",
      );
      writeFileSync(
        join(dir, "lab/fast-done.ts"),
        `import { config, done, still } from "live-studio/lab";
(async () => {
  const cfg = await config();
  for (const s of cfg.stills) {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    await still(s.name, c, 0.9);
  }
  await done();
  window.close();
})();
`,
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ "live-studio": { chrome: VAULT_CHROME } }),
      );

      for (let run = 0; run < 3; run++) {
        const res = spawnSync(
          "bun",
          [
            RENDER_CLI,
            "stills",
            "--entry",
            "lab/fast-done.ts",
            "--at",
            "0.1",
            "--retries",
            "0",
            "--fresh-cache",
          ],
          {
            cwd: dir,
            encoding: "utf8",
            timeout: 45_000,
            env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1" },
          },
        );
        expect(res.status, res.stdout + res.stderr).toBe(0);
        expect(res.stderr).not.toContain("Chrome exited");
        expect(existsSync(join(dir, "renders/still_0.1s.jpg"))).toBe(true);
      }
    } finally {
      safeRm(dir);
    }
  }, 90_000);

  test("POST /recycle followed immediately by window.close() recycles without spurious retry under --retries 0", () => {
    if (!existsSync(VAULT_CHROME)) return;
    const dir = mkdtempSync(join(tmpdir(), "wave5-recycle-close-"));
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
        join(dir, "lab/fast-recycle.ts"),
        `import { config, done, log, post } from "live-studio/lab";
(async () => {
  const cfg = await config();
  const unchanged = cfg.clip?.unchanged ?? [];
  await log("FAST_RECYCLE:" + JSON.stringify(unchanged));
  const todo = [0, 1].filter((i) => !unchanged.includes(i));
  const res = await post("/chunk/" + todo[0], ${tinyMp4()});
  if (res.headers.get("x-recycle-chrome") === "1" && todo.length > 1) {
    await post("/recycle", "2");
  } else {
    await done();
  }
  window.close();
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
          "clip",
          "--entry",
          "lab/fast-recycle.ts",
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
      expect(res.status, res.stdout + res.stderr).toBe(0);
      expect(res.stderr).not.toContain("Chrome exited");
      expect(res.stdout).toContain("recycling headless Chrome between chunks");
      const seen = [...res.stdout.matchAll(/FAST_RECYCLE:(\[[^\n]*\])/g)].map((m) =>
        JSON.parse(m[1]!),
      );
      expect(seen).toEqual([[], [0]]);
    } finally {
      safeRm(dir);
    }
  }, 90_000);
});

describe("Wave-5 releaseFinalDraw OpenFilm/transitions cleanup & scopes runId ownership (#167-2, #167-3)", () => {
  test("releaseFinalDraw invokes disposeOpenFilm and disposeTransitions before renderer.dispose/forceContextLoss", async () => {
    const page = await openWave5BrowserPage();
    try {
      const result = await page.run<{
        toggleOrder: string[];
        toggleContextLost: boolean;
        splitOrder: string[];
        cancelOrder: string[];
        cancelled: boolean;
      }>("testReleaseFinalDrawOpenFilmAndTransitions()");

      expect(result.toggleContextLost).toBe(true);
      expect(result.cancelled).toBe(true);
      for (const order of [result.toggleOrder, result.splitOrder, result.cancelOrder]) {
        const openFilmIdx = order.indexOf("disposeOpenFilm");
        const transitionsIdx = order.indexOf("disposeTransitions");
        const rendererIdx = order.indexOf("renderer.dispose");
        const forceLossIdx = order.indexOf("forceContextLoss");
        expect(openFilmIdx).toBeGreaterThanOrEqual(0);
        expect(transitionsIdx).toBeGreaterThanOrEqual(0);
        expect(rendererIdx).toBeGreaterThan(openFilmIdx);
        expect(rendererIdx).toBeGreaterThan(transitionsIdx);
        expect(forceLossIdx).toBeGreaterThan(rendererIdx);
      }
    } finally {
      page.close();
    }
  }, 45_000);

  test("disposeScopesGpu during in-flight read prevents stale readAll from stealing queued frames or clobbering scopeState", async () => {
    const page = await openWave5BrowserPage();
    try {
      const result = await page.run<{
        afterStaleResumeWithQueued: {
          d2ActiveMaps: number;
          d2TotalMaps: number;
          d2ConcurrentErrors: number;
        };
        afterD2Finished: {
          d2TotalMaps: number;
          d2ConcurrentErrors: number;
        };
        afterStaleFinallyClobberCheck: {
          d4ActiveMaps: number;
          d4TotalMaps: number;
          d4ConcurrentErrors: number;
        };
        afterD4Finished: {
          d4TotalMaps: number;
          d4ConcurrentErrors: number;
        };
        bitmapsCreated: number;
        bitmapsClosed: number;
      }>("testScopesRunIdOwnership()");

      expect(result.afterStaleResumeWithQueued).toEqual({
        d2ActiveMaps: 1,
        d2TotalMaps: 1,
        d2ConcurrentErrors: 0,
      });
      expect(result.afterD2Finished).toEqual({
        d2TotalMaps: 2,
        d2ConcurrentErrors: 0,
      });
      expect(result.afterStaleFinallyClobberCheck).toEqual({
        d4ActiveMaps: 1,
        d4TotalMaps: 1,
        d4ConcurrentErrors: 0,
      });
      expect(result.afterD4Finished).toEqual({
        d4TotalMaps: 2,
        d4ConcurrentErrors: 0,
      });
      expect(result.bitmapsClosed).toBe(result.bitmapsCreated);
    } finally {
      page.close();
    }
  }, 45_000);
});
