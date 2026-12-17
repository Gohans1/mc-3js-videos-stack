import { build, spawn, type Subprocess, which, write } from "bun";
import { existsSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadKillProcess } from "../kill-process";
import { LOCAL } from "../vault.mjs";
import type { FaceResult } from "./faces";

const entry = fileURLToPath(new URL("./face-preview-page.ts", import.meta.url));
const levels = ["light", "medium", "strong"] as const;
export type FaceSample = FaceResult & { level?: (typeof levels)[number] };
export interface FacePreviewOptions {
  spawnImpl?: (...args: Parameters<typeof spawn>) => Pick<Subprocess, "pid" | "exited" | "exitCode" | "kill">;
  buildImpl?: typeof build;
  killTreeImpl?: (pid: number, fallbackKill: () => void) => void;
  attachKillImpl?: (pid: number) => boolean;
  timeoutMs?: number;
}

export async function facePreview(
  recipes: FaceResult[],
  filmChrome?: string,
  opts?: FacePreviewOptions,
): Promise<string> {
  const rawChrome = typeof filmChrome === "string" ? filmChrome.trim() : "";
  const configured = rawChrome ? resolve(rawChrome) : undefined;
  const baseChrome = rawChrome ? basename(rawChrome).toLowerCase() : "";
  const isDefaultChrome =
    !rawChrome ||
    baseChrome === "chrome-headless-shell.exe" ||
    baseChrome === "chrome-headless-shell";
  const envChrome = process.env.CHROME?.trim() ? resolve(process.env.CHROME.trim()) : undefined;
  const shell = join(
    LOCAL,
    "tools/chrome-headless-shell",
    process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell",
  );
  const winChrome =
    process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          process.env.LOCALAPPDATA
            ? join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe")
            : undefined,
        ]
      : [];
  const chrome = (
    isDefaultChrome
      ? [envChrome, configured, shell, ...winChrome, which("chromium"), which("google-chrome")]
      : [configured, envChrome, shell, ...winChrome, which("chromium"), which("google-chrome")]
  ).find((file): file is string => !!file && existsSync(file));
  if (!chrome)
    return "preview unavailable: run bun run setup:chrome, or set CHROME / live-studio.chrome in this film";
  const samples: FaceSample[] = recipes.flatMap((recipe) =>
    recipe.type === "ramp" ? levels.map((level) => ({ ...recipe, level })) : [recipe]);
  const folder = mkdtempSync(join(tmpdir(), "gohans-face-"));
  const png = join(folder, "faces.png");
  const profile = join(folder, "chrome");
  const html = join(folder, "preview.html");
  const timeoutMs = opts?.timeoutMs ?? 25_000;
  const buildFn = opts?.buildImpl ?? build;
  const spawnFn = opts?.spawnImpl ?? spawn;
  let browser: Pick<Subprocess, "pid" | "exited" | "exitCode" | "kill"> | null = null;
  let killTreeFn = opts?.killTreeImpl;
  let attachKillFn = opts?.attachKillImpl;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let ok = false;
  try {
    if (!killTreeFn || !attachKillFn) {
      const helpers = await loadKillProcess().catch(() => null);
      killTreeFn ??= helpers?.killProcessTree;
      attachKillFn ??= helpers?.attachChildToKillOnExit;
    }
    const built = await buildFn({ entrypoints: [entry], target: "browser", format: "iife", minify: true });
    if (!built.success) return "preview unavailable: could not bundle the face renderer";
    const js = await built.outputs[0]!.text();
    const columns = Math.min(6, Math.ceil(Math.sqrt(samples.length)));
    const width = columns * 224 + 16;
    const height = Math.ceil(samples.length / columns) * 248 + 16;
    await write(html, `<!doctype html><meta charset="utf-8"><style>
      *{box-sizing:border-box}body{display:grid;grid-template-columns:repeat(${columns},224px);margin:8px;background:#14191d;color:#f2eee7;font:600 15px system-ui}
      article{height:248px;padding:10px;text-align:center}canvas{display:block;background:#7fb8f5;border-radius:8px}p{margin:6px 0 0}
      </style><body><script type="application/json" id="recipes">${JSON.stringify(samples).replaceAll("<", "\\u003c")}</script>
      <script>${js.replace(/<\/script/gi, "<\\/script")}</script>`);
    const ac = new AbortController();
    browser = spawnFn(
      [
        chrome,
        "--headless",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        "--no-default-browser-check",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        `--user-data-dir=${profile}`,
        `--window-size=${width},${height}`,
        `--screenshot=${png}`,
        pathToFileURL(html).href,
      ],
      { stdout: "ignore", stderr: "ignore", windowsHide: true, signal: ac.signal },
    );
    if (browser.pid) attachKillFn?.(browser.pid);
    const killBrowserTree = () => {
      if (!browser) return;
      const fallback = () => {
        try {
          browser?.kill("SIGKILL");
        } catch {}
      };
      if (browser.pid && killTreeFn) killTreeFn(browser.pid, fallback);
      else fallback();
    };
    timer = setTimeout(() => {
      timedOut = true;
      killBrowserTree();
      ac.abort();
    }, timeoutMs);
    await browser.exited;
    if (timedOut) return "preview unavailable: headless Chrome timed out";
    if (!existsSync(png))
      return "preview unavailable: headless Chrome did not capture the face";
    ok = true;
    return `preview PNG: ${png}`;
  } catch (error) {
    if (timedOut) return "preview unavailable: headless Chrome timed out";
    return `preview unavailable: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    clearTimeout(timer);
    if (browser && (timedOut || !ok || browser.exitCode === null)) {
      const fallback = () => {
        try {
          browser?.kill("SIGKILL");
        } catch {}
      };
      if (browser.pid && killTreeFn) killTreeFn(browser.pid, fallback);
      else fallback();
      await Promise.race([
        browser.exited.catch(() => undefined),
        new Promise((done) => setTimeout(done, 200)),
      ]);
    }
    if (ok) {
      await Promise.allSettled([
        rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }),
        rm(html, { force: true }),
      ]);
    } else {
      await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(
        () => undefined,
      );
    }
  }
}
