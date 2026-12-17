import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

import sharp from "sharp";

import * as killProcessRaw from "../../live-studio/src/kill-process.mjs";
import {
  CHROME_HYGIENE_ARGV,
  createWebViewProfile,
  removeProfileDir,
} from "../../../scripts/webview-profile";
import { ASSETS_CATALOG } from "../src/assets/catalog";
import { DANCE_CATALOG } from "../src/dances/catalog.generated";
import { PRESETS } from "../src/presets";
import type { SkyPresetId } from "../src/types";

type ThumbDomain = "camera" | "dances" | "assets";

interface CliOptions {
  force: boolean;
  only: ThumbDomain | null;
  limit: number | null;
}

interface CaptureResult {
  dataUrl: string;
  width: number;
  height: number;
}

interface RenderItem {
  domain: ThumbDomain;
  id: string;
  outPath: string;
  skyPreset: SkyPresetId;
}

const { attachChildToKillOnExit, killProcessTree } = killProcessRaw as unknown as {
  attachChildToKillOnExit?: (pid: number) => boolean;
  killProcessTree: (pid: number, fallbackKill?: () => void) => void;
};

const CAMERA_LAB_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(CAMERA_LAB_ROOT, "../..");
const DIST_DIR = resolve(CAMERA_LAB_ROOT, "dist");
const THUMBS_DIR = resolve(CAMERA_LAB_ROOT, "public/thumbs");
const VIEWPORT_WIDTH = 960;
const VIEWPORT_HEIGHT = 600;
const CAPTURE_WIDTH = 480;
const CAPTURE_HEIGHT = 300;
const THUMB_WIDTH = 360;
const THUMB_HEIGHT = 225;
const WEBP_QUALITY = 82;
const MIN_VALID_BYTES = 800;
const ITEM_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 1;

const TWILIGHT_ASSET_IDS = new Set([
  "street-neon-sign",
  "outdoor-campfire",
  "outdoor-candles",
  "home-table-lamp",
  "home-floor-lamp",
  "construction-work-lamp",
  "street-traffic-signal",
]);

const ANIMATED_VFX_ASSET_IDS = new Set(["outdoor-kicked-dust"]);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const HELP = `Render WebP preview thumbnails for camera-lab presets, dances, and assets.

Usage:
  bun scripts/render-thumbs.ts [options]

Options:
  --only=assets|dances|camera   Render only one domain
  --limit=N                     Stop after rendering N items
  --force                       Re-render existing thumbnails (> 800 B)
  --help, -h                    Show this help`;

function parseArgs(argv: string[]): CliOptions {
  let force = false;
  let only: ThumbDomain | null = null;
  let limit: number | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      console.log(HELP);
      process.exit(0);
    }
    if (arg === "--force") {
      force = true;
      continue;
    }
    if (arg.startsWith("--only=") || arg === "--only") {
      const val = arg.startsWith("--only=") ? arg.slice("--only=".length) : argv[++i];
      if (val !== "assets" && val !== "dances" && val !== "camera") {
        throw new Error(`Invalid --only value: ${String(val)}`);
      }
      only = val;
      continue;
    }
    if (arg.startsWith("--limit=") || arg === "--limit") {
      const raw = arg.startsWith("--limit=") ? arg.slice("--limit=".length) : argv[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`Invalid --limit value: ${String(raw)}`);
      }
      limit = n;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return { force, only, limit };
}

function resolveChromeBinary(): string {
  const envChrome = process.env.CHROME?.trim() ? resolve(process.env.CHROME.trim()) : undefined;
  const shellName =
    process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const vaultShell = join(REPO_ROOT, "vault/tools/chrome-headless-shell", shellName);
  const candidates =
    process.platform === "win32"
      ? [
          envChrome,
          vaultShell,
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          process.env.LOCALAPPDATA
            ? join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe")
            : undefined,
        ]
      : [
          envChrome,
          vaultShell,
          Bun.which("chromium") ?? undefined,
          Bun.which("google-chrome") ?? undefined,
        ];

  const found = candidates.find((p): p is string => Boolean(p && existsSync(p)));
  if (!found) {
    throw new Error(
      `No headless Chrome found (checked ${vaultShell}). Run "bun run setup:chrome" or set CHROME.`,
    );
  }
  return found;
}

function startDistServer(): { url: string; stop: () => void } {
  const indexHtml = join(DIST_DIR, "index.html");
  if (!existsSync(indexHtml)) {
    throw new Error(`Missing ${indexHtml}. Run "bun run build" in packages/camera-lab first.`);
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405 });
      }
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(new URL(req.url).pathname);
      } catch {
        return new Response("Bad Request", { status: 400 });
      }
      const relPath = decodedPath.replace(/^\/+/, "");
      const normalizedPath = `/${relPath}`;
      const candidate = relPath ? resolve(DIST_DIR, relPath) : indexHtml;
      if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      try {
        if (statSync(candidate).isFile()) {
          const ext = extname(candidate).toLowerCase();
          const file = Bun.file(candidate);
          return new Response(req.method === "HEAD" ? null : file, {
            status: 200,
            headers: {
              "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
              "Content-Length": String(file.size),
            },
          });
        }
      } catch {}
      if (
        normalizedPath.startsWith("/assets/") ||
        normalizedPath.startsWith("/dances/") ||
        normalizedPath.startsWith("/thumbs/")
      ) {
        return new Response("Not Found", { status: 404 });
      }
      const fallback = Bun.file(indexHtml);
      return new Response(req.method === "HEAD" ? null : fallback, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": String(fallback.size),
        },
      });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`Timed out after ${ms}ms: ${label}`));
    }, ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        rejectPromise(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

interface CdpClient {
  send: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<T>;
  evalInPage: <T = unknown>(expression: string, timeoutMs?: number) => Promise<T>;
  close: () => Promise<void>;
}

async function openCdpPage(chromePath: string): Promise<CdpClient> {
  const profileDir = createWebViewProfile("camera-lab-thumbs-", { reuse: false });
  const isHeadlessShell = /chrome-headless-shell/i.test(basename(chromePath));
  const args = [
    ...(isHeadlessShell ? ["--headless"] : ["--headless=new"]),
    "--remote-debugging-port=0",
    `--window-size=${VIEWPORT_WIDTH},${VIEWPORT_HEIGHT}`,
    "--use-gl=angle",
    ...(process.platform === "win32" ? ["--use-angle=d3d11"] : []),
    "--enable-gpu",
    "--ignore-gpu-blocklist",
    "--disable-gpu-vsync",
    "--disable-frame-rate-limit",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--autoplay-policy=no-user-gesture-required",
    ...CHROME_HYGIENE_ARGV,
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ];

  const proc: ChildProcess = spawn(chromePath, args, {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  if (proc.pid) attachChildToKillOnExit?.(proc.pid);

  let ws: WebSocket | null = null;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    try {
      ws?.close();
    } catch {}
    if (proc.pid) {
      killProcessTree(proc.pid, () => proc.kill());
    } else {
      try {
        proc.kill();
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 250));
    removeProfileDir(profileDir);
  };
  const onSigInt = () => {
    void close().finally(() => process.exit(130));
  };
  const onSigTerm = () => {
    void close().finally(() => process.exit(143));
  };
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  try {
    let stderrBuf = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString();
    });

    const portFile = join(profileDir, "DevToolsActivePort");
    let devToolsPort: string | null = null;
    for (let i = 0; i < 200; i++) {
      if (proc.exitCode !== null) {
        throw new Error(`Chrome exited early (${proc.exitCode}): ${stderrBuf}`);
      }
      if (existsSync(portFile)) {
        const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
        if (lines.length >= 2 && lines[0]) {
          devToolsPort = lines[0].trim();
          break;
        }
      }
      const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderrBuf);
      if (m?.[1]) {
        devToolsPort = m[1];
        break;
      }
      await Bun.sleep(100);
    }

    if (!devToolsPort) {
      throw new Error(`Chrome failed to open DevTools port within 20s: ${stderrBuf}`);
    }

    const targetsRes = await withTimeout(
      fetch(`http://127.0.0.1:${devToolsPort}/json/list`),
      10_000,
      "fetch /json/list",
    );
    const targets = (await targetsRes.json()) as Array<{
      type?: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No page target found in Chrome DevTools");
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await withTimeout(
      new Promise<void>((res, rej) => {
        ws!.addEventListener("open", () => res(), { once: true });
        ws!.addEventListener("error", () => rej(new Error("CDP WebSocket error")), { once: true });
      }),
      10_000,
      "open CDP WebSocket",
    );

    let nextId = 1;
    let wsClosedReason: string | null = null;
    const pending = new Map<
      number,
      { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
    >();
    const rejectAllPending = (reason: string) => {
      wsClosedReason ??= reason;
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
      }
      pending.clear();
    };
    ws.addEventListener("close", () => rejectAllPending("CDP WebSocket closed"));
    ws.addEventListener("error", () => rejectAllPending("CDP WebSocket error"));
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        result?: unknown;
        error?: { message?: string; code?: number };
      };
      if (!msg.id) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(`${msg.error.message ?? "CDP error"} (${msg.error.code ?? -1})`));
      } else {
        entry.resolve(msg.result);
      }
    });

    const send = <T = unknown>(
      method: string,
      params: Record<string, unknown> = {},
      timeoutMs = ITEM_TIMEOUT_MS,
    ): Promise<T> =>
      new Promise<T>((res, rej) => {
        if (wsClosedReason !== null || ws?.readyState !== WebSocket.OPEN) {
          rej(new Error(wsClosedReason ?? "CDP WebSocket closed"));
          return;
        }
        const id = nextId++;
        const timer = setTimeout(() => {
          if (!pending.delete(id)) return;
          rej(new Error(`Timed out after ${timeoutMs}ms: ${method}`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, {
          resolve: (v) => res(v as T),
          reject: rej,
          timer,
        });
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          pending.delete(id);
          clearTimeout(timer);
          rej(err instanceof Error ? err : new Error(String(err)));
        }
      });

    const evalInPage = async <T = unknown>(
      expression: string,
      timeoutMs = ITEM_TIMEOUT_MS,
    ): Promise<T> => {
      const res = await send<{
        result?: { value?: T };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true,
        },
        timeoutMs,
      );
      if (res.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            "Runtime.evaluate exception",
        );
      }
      return res.result?.value as T;
    };

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT_WIDTH,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

    return { send, evalInPage, close };
  } catch (err) {
    await close();
    throw err;
  }
}

function buildQueue(opts: CliOptions): RenderItem[] {
  const all: RenderItem[] = [];
  if (!opts.only || opts.only === "camera") {
    for (const preset of PRESETS) {
      all.push({
        domain: "camera",
        id: preset.id,
        outPath: join(THUMBS_DIR, "camera", `${preset.id}.webp`),
        skyPreset: "morning",
      });
    }
  }
  if (!opts.only || opts.only === "dances") {
    for (const dance of DANCE_CATALOG) {
      all.push({
        domain: "dances",
        id: dance.id,
        outPath: join(THUMBS_DIR, "dances", `${dance.id}.webp`),
        skyPreset: "golden",
      });
    }
  }
  if (!opts.only || opts.only === "assets") {
    for (const asset of ASSETS_CATALOG) {
      all.push({
        domain: "assets",
        id: asset.id,
        outPath: join(THUMBS_DIR, "assets", `${asset.id}.webp`),
        skyPreset: TWILIGHT_ASSET_IDS.has(asset.id) ? "twilight" : "morning",
      });
    }
  }
  return all;
}

function isAlreadyValid(filePath: string): boolean {
  try {
    return statSync(filePath).size > MIN_VALID_BYTES;
  } catch {
    return false;
  }
}

function buildDomainSetupExpr(domain: ThumbDomain): string {
  if (domain === "camera") {
    return `(async () => {
      const api = window.__cameraLab;
      await api.setDomain("camera");
      api.setViewMode("cam");
      api.setCompare(false);
      api.setPlaying(false);
      api.setGuides([]);
      api.setSkyPreset("morning");
      return true;
    })()`;
  }
  if (domain === "dances") {
    return `(async () => {
      const api = window.__cameraLab;
      await api.setDomain("dances");
      api.setSkyPreset("golden");
      api.setDanceAngle("three-quarter");
      api.setPlaying(false);
      return true;
    })()`;
  }
  return `(async () => {
    const api = window.__cameraLab;
    await api.setDomain("assets");
    api.setAssetAngle("three-quarter");
    api.setAssetCutaway(true);
    api.setPlaying(false);
    api.setSkyPreset("morning");
    return true;
  })()`;
}

function buildItemCaptureExpr(item: RenderItem): string {
  const idJson = JSON.stringify(item.id);
  const skyJson = JSON.stringify(item.skyPreset);
  if (item.domain === "camera") {
    return `(async () => {
      const api = window.__cameraLab;
      api.setShot(${idJson});
      api.seek(0.45);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return api.captureFrame({ width: ${CAPTURE_WIDTH}, height: ${CAPTURE_HEIGHT}, mime: "image/png" });
    })()`;
  }
  if (item.domain === "dances") {
    return `(async () => {
      const api = window.__cameraLab;
      await api.setDance(${idJson});
      api.seek(0.35);
      await new Promise((resolve, reject) => {
        let frames = 0;
        const deadline = performance.now() + ${ITEM_TIMEOUT_MS - 1500};
        const tick = () => {
          frames += 1;
          const dt = api.getTelemetry().danceTelemetry;
          if (dt?.error) return reject(new Error("Dance load failed: " + dt.error));
          if (frames >= 2 && dt && !dt.loading) {
            if (dt.danceId !== ${idJson}) {
              return reject(new Error("Dance mismatch: expected " + ${idJson} + ", got " + dt.danceId));
            }
            return resolve();
          }
          if (performance.now() > deadline) return reject(new Error("Dance settle timeout: " + ${idJson}));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return api.captureFrame({ width: ${CAPTURE_WIDTH}, height: ${CAPTURE_HEIGHT}, mime: "image/png" });
    })()`;
  }
  const stepPlayingMs = ANIMATED_VFX_ASSET_IDS.has(item.id) ? 350 : 0;
  return `(async () => {
    const api = window.__cameraLab;
    api.setSkyPreset(${skyJson});
    await api.setAsset(${idJson});
    await new Promise((resolve, reject) => {
      let frames = 0;
      const deadline = performance.now() + ${ITEM_TIMEOUT_MS - 1500};
      const tick = () => {
        frames += 1;
        const at = api.getTelemetry().assetTelemetry;
        if (at?.error) return reject(new Error("Asset load failed: " + at.error));
        if (frames >= 3 && at && !at.loading && !at.streaming) {
          if (at.assetId !== ${idJson}) {
            return reject(new Error("Asset mismatch: expected " + ${idJson} + ", got " + at.assetId));
          }
          return resolve();
        }
        if (performance.now() > deadline) return reject(new Error("Asset settle timeout: " + ${idJson}));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if (${stepPlayingMs} > 0) {
      api.setPlaying(true);
      await new Promise((r) => setTimeout(r, ${stepPlayingMs}));
      api.setPlaying(false);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    return api.captureFrame({ width: ${CAPTURE_WIDTH}, height: ${CAPTURE_HEIGHT}, mime: "image/png" });
  })()`;
}

async function decodeAndSaveWebp(
  item: RenderItem,
  shot: CaptureResult,
): Promise<{ bytes: number; maxStdev: number; meanLum: number }> {
  const commaIdx = shot.dataUrl.indexOf(",");
  if (commaIdx < 0) {
    throw new Error(`Invalid dataUrl for ${item.domain}/${item.id}`);
  }
  const pngBuffer = Buffer.from(shot.dataUrl.slice(commaIdx + 1), "base64");
  const webpBuffer = await sharp(pngBuffer)
    .resize(THUMB_WIDTH, THUMB_HEIGHT, { fit: "fill" })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();

  if (webpBuffer.byteLength <= MIN_VALID_BYTES) {
    throw new Error(
      `Thumbnail too small (${webpBuffer.byteLength} B) for ${item.domain}/${item.id}`,
    );
  }

  const stats = await sharp(webpBuffer).stats();
  const rgb = stats.channels.slice(0, 3);
  const maxStdev = Math.max(...rgb.map((c) => c.stdev));
  const meanLum =
    0.2126 * (rgb[0]?.mean ?? 0) + 0.7152 * (rgb[1]?.mean ?? 0) + 0.0722 * (rgb[2]?.mean ?? 0);

  mkdirSync(resolve(item.outPath, ".."), { recursive: true });
  const tmpPath = `${item.outPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, webpBuffer);
  try {
    renameSync(tmpPath, item.outPath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {}
    throw err;
  }

  return { bytes: webpBuffer.byteLength, maxStdev, meanLum };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allItems = buildQueue(opts);

  mkdirSync(join(THUMBS_DIR, "camera"), { recursive: true });
  mkdirSync(join(THUMBS_DIR, "dances"), { recursive: true });
  mkdirSync(join(THUMBS_DIR, "assets"), { recursive: true });

  const pendingAll = opts.force ? allItems : allItems.filter((item) => !isAlreadyValid(item.outPath));
  const queue = opts.limit !== null ? pendingAll.slice(0, opts.limit) : pendingAll;
  const skipped = allItems.length - pendingAll.length;

  console.log(
    `[render-thumbs] total=${allItems.length} skipped=${skipped} queued=${queue.length}`,
  );
  if (queue.length === 0) {
    return;
  }

  const startMs = performance.now();
  const chromePath = resolveChromeBinary();
  const distServer = startDistServer();
  let cdp: CdpClient | null = null;

  try {
    cdp = await openCdpPage(chromePath);
    const targetUrl = `${distServer.url}/#domain=camera&view=cam&sky=morning`;
    await cdp.send("Page.navigate", { url: targetUrl });

    await cdp.evalInPage(
      `new Promise((resolve, reject) => {
        const deadline = performance.now() + 18000;
        const poll = () => {
          if (window.__cameraLab) return resolve(true);
          if (performance.now() > deadline) return reject(new Error("window.__cameraLab ready timeout"));
          requestAnimationFrame(poll);
        };
        poll();
      })`,
      20_000,
    );

    let activeDomain: ThumbDomain | null = null;
    let rendered = 0;
    let flatWarnings = 0;
    let totalBytes = 0;

    for (const item of queue) {
      if (activeDomain !== item.domain) {
        await cdp.evalInPage(buildDomainSetupExpr(item.domain), ITEM_TIMEOUT_MS);
        activeDomain = item.domain;
      }

      let lastErr: Error | null = null;
      let saved: { bytes: number; maxStdev: number; meanLum: number } | null = null;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
          if (attempt > 0) {
            await cdp.evalInPage(buildDomainSetupExpr(item.domain), ITEM_TIMEOUT_MS);
          }
          const shot = await cdp.evalInPage<CaptureResult>(
            buildItemCaptureExpr(item),
            ITEM_TIMEOUT_MS,
          );
          saved = await decodeAndSaveWebp(item, shot);
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
      }

      if (!saved) {
        throw new Error(
          `Failed ${item.domain}/${item.id} after ${MAX_RETRIES + 1} attempts: ${lastErr?.message}`,
        );
      }

      rendered += 1;
      totalBytes += saved.bytes;
      if (saved.maxStdev < 3) {
        flatWarnings += 1;
        console.warn(
          `[warn] flat image ${item.domain}/${item.id}: stdev=${saved.maxStdev.toFixed(2)} lum=${saved.meanLum.toFixed(1)}`,
        );
      }
      if (rendered % 20 === 0 || rendered === queue.length) {
        const elapsedSec = ((performance.now() - startMs) / 1000).toFixed(1);
        console.log(
          `[render-thumbs] ${rendered}/${queue.length} (${item.domain}/${item.id}, ${(saved.bytes / 1024).toFixed(1)} KB, ${elapsedSec}s)`,
        );
      }
    }

    const totalSec = ((performance.now() - startMs) / 1000).toFixed(2);
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
    console.log(
      `[render-thumbs] done: rendered=${rendered} totalMB=${totalMb} elapsed=${totalSec}s flatWarnings=${flatWarnings}`,
    );
  } finally {
    await cdp?.close();
    distServer.stop();
  }
}

await main();
