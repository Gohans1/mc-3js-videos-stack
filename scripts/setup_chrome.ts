import { spawnSync } from "node:child_process";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { renameWithRetrySync } from "./real-asset/ledger.ts";
import { LOCAL } from "./vault.mjs";
import { awaitZipClose, trackZipClose } from "./zip-close.mjs";

export const CHROME_FOR_TESTING_JSON =
  "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json";

export type ChromePlatformTag = "win64" | "mac-arm64" | "mac-x64" | "linux64";

export interface ChromeInstallState {
  installed: boolean;
  binaryPath: string;
  installDir: string;
  version: string | null;
  platformTag: ChromePlatformTag;
}

export interface ChromeDownloadTarget {
  version: string;
  platformTag: ChromePlatformTag;
  url: string;
}

export interface SetupChromeResult extends ChromeInstallState {
  ok: boolean;
  checkOnly: boolean;
  downloaded: boolean;
  error?: string;
}

interface YauzlEntry {
  fileName: string;
  externalFileAttributes: number;
}

interface YauzlZipFile {
  isOpen: boolean;
  on(event: "entry", cb: (entry: YauzlEntry) => void): void;
  on(event: "end", cb: () => void): void;
  on(event: "error", cb: (err: Error) => void): void;
  once(event: "close" | "error", cb: (...args: unknown[]) => void): void;
  off(event: "close" | "error", cb: (...args: unknown[]) => void): void;
  readEntry(): void;
  openReadStream(
    entry: YauzlEntry,
    cb: (err: Error | null, stream?: NodeJS.ReadableStream) => void,
  ): void;
  close(): void;
}

interface YauzlModule {
  open(
    path: string,
    opts: { lazyEntries: boolean },
    cb: (err: Error | null, zip?: YauzlZipFile) => void,
  ): void;
}

const require = createRequire(import.meta.url);
const yauzl = require("yauzl") as YauzlModule;

const HELP = `Installs or checks official Chrome for Testing chrome-headless-shell inside vault/tools/chrome-headless-shell.

Usage (from the repo root):
  bun run setup:chrome            download and install if missing (idempotent)
  bun run setup:chrome --check    verify install without downloading
  bun run setup:chrome --force    re-download and atomically replace existing install

Options:
  --check   Check whether chrome-headless-shell is installed (no network)
  --force   Re-download and replace even when already installed
  --json    Print structured JSON summary to stdout`;

export function chromePlatformTag(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ChromePlatformTag {
  if (platform === "win32") return "win64";
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : "mac-x64";
  return "linux64";
}

export function chromeBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
}

const probeBinaryVersion = (binaryPath: string): string | null => {
  try {
    const res = spawnSync(binaryPath, ["--version"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10_000,
    });
    if (res.status !== 0) return null;
    const match = /(\d+\.\d+\.\d+\.\d+)/.exec(`${res.stdout ?? ""} ${res.stderr ?? ""}`);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
};

export function findChromeHeadlessShell(
  opts: {
    local?: string;
    platform?: NodeJS.Platform;
    arch?: string;
    probeVersion?: boolean;
  } = {},
): ChromeInstallState {
  const local = opts.local ?? LOCAL;
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const platformTag = chromePlatformTag(platform, arch);
  const installDir = join(local, "tools", "chrome-headless-shell");
  const binaryPath = join(installDir, chromeBinaryName(platform));
  const installed = existsSync(binaryPath) && statSync(binaryPath).isFile();
  let version: string | null = null;
  if (installed) {
    const stampPath = join(installDir, ".version");
    if (existsSync(stampPath)) {
      const raw = readFileSync(stampPath, "utf8").trim();
      if (raw) version = raw;
    }
    if (!version && (opts.probeVersion ?? true)) {
      version = probeBinaryVersion(binaryPath);
    }
  }
  return { installed, binaryPath, installDir, version, platformTag };
}

interface CftManifest {
  channels?: {
    Stable?: {
      version?: string;
      downloads?: {
        "chrome-headless-shell"?: Array<{ platform?: string; url?: string }>;
      };
    };
  };
}

export async function resolveChromeDownloadUrl(
  opts: {
    platform?: NodeJS.Platform;
    arch?: string;
    manifestUrl?: string;
    fetchFn?: typeof fetch;
  } = {},
): Promise<ChromeDownloadTarget> {
  const platformTag = chromePlatformTag(opts.platform, opts.arch);
  const manifestUrl = opts.manifestUrl ?? CHROME_FOR_TESTING_JSON;
  const fetchFn = opts.fetchFn ?? fetch;
  const res = await fetchFn(manifestUrl, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`Chrome for Testing manifest answered HTTP ${res.status}: ${manifestUrl}`);
  }
  const data = (await res.json()) as CftManifest;
  const stable = data.channels?.Stable;
  const version = stable?.version?.trim();
  const list = stable?.downloads?.["chrome-headless-shell"];
  const hit = list?.find((item) => item.platform === platformTag);
  if (!version || !hit?.url) {
    throw new Error(`No chrome-headless-shell download entry for platform "${platformTag}"`);
  }
  return { version, platformTag, url: hit.url };
}

const stripTopChromeDir = (entryName: string, platformTag?: string): string => {
  const normalized = entryName.replaceAll("\\", "/");
  const segments = normalized.split("/").filter(Boolean);
  if (!segments.length) return "";
  if (
    segments.length > 1 &&
    (segments[0] === `chrome-headless-shell-${platformTag}` ||
      /^chrome-headless-shell-[a-z0-9-]+$/i.test(segments[0]!))
  ) {
    return segments.slice(1).join("/");
  }
  return segments.join("/");
};

export async function extractChromeHeadlessZip(
  zipPath: string,
  destDir: string,
  opts: { platformTag?: string; platform?: NodeJS.Platform } = {},
): Promise<{ files: number }> {
  const platform = opts.platform ?? process.platform;
  const base = resolve(destDir);
  mkdirSync(base, { recursive: true });
  const basePrefix = base.endsWith(sep) ? base : `${base}${sep}`;

  const zipFile = await new Promise<YauzlZipFile>((ok, fail) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zf) => {
      if (err || !zf) fail(err ?? new Error(`Failed to open zip: ${zipPath}`));
      else ok(zf);
    });
  });
  trackZipClose(zipFile);

  let files = 0;
  try {
    await new Promise<void>((done, fail) => {
      let settled = false;
      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        if (err !== undefined) {
          if (zipFile.isOpen) zipFile.close();
          fail(
            err instanceof Error
              ? err
              : new Error(typeof err === "string" ? err : (JSON.stringify(err) ?? "Unknown error")),
          );
        } else {
          done();
        }
      };
      zipFile.on("error", (err) => finish(err));
      zipFile.on("end", () => finish());
      zipFile.on("entry", (entry) => {
        try {
          const raw = entry.fileName.replaceAll("\\", "/");
          if (raw.endsWith("/")) {
            zipFile.readEntry();
            return;
          }
          if (
            !raw ||
            raw.includes("\0") ||
            raw.startsWith("/") ||
            /^[a-z]:/i.test(raw) ||
            raw.split("/").some((s) => s === "..")
          ) {
            finish(new Error(`Refusing unsafe zip entry: ${entry.fileName}`));
            return;
          }
          const rel = stripTopChromeDir(raw, opts.platformTag);
          if (!rel) {
            zipFile.readEntry();
            return;
          }
          const target = resolve(base, rel);
          if (!target.startsWith(basePrefix)) {
            finish(new Error(`Refusing zip entry outside target directory: ${entry.fileName}`));
            return;
          }
          mkdirSync(dirname(target), { recursive: true });
          zipFile.openReadStream(entry, (err, stream) => {
            if (err || !stream) {
              finish(err ?? new Error(`Failed to read zip entry: ${entry.fileName}`));
              return;
            }
            const destroyStream = () => {
              (stream as NodeJS.ReadableStream & { destroy?: () => void }).destroy?.();
            };
            try {
              pipeline(stream, createWriteStream(target))
                .then(() => {
                  if (platform !== "win32") {
                    const mode = (entry.externalFileAttributes >>> 16) & 0o777;
                    if (mode) chmodSync(target, mode);
                  }
                  files++;
                  zipFile.readEntry();
                })
                .catch((pipeErr: unknown) => {
                  destroyStream();
                  finish(pipeErr);
                });
            } catch (writeErr) {
              destroyStream();
              finish(writeErr);
            }
          });
        } catch (entryErr) {
          finish(entryErr);
        }
      });
      zipFile.readEntry();
    });
  } finally {
    await awaitZipClose(zipFile);
  }

  return { files };
}

const downloadToFile = async (
  url: string,
  destPath: string,
  fetchFn: typeof fetch,
): Promise<void> => {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
  }
  mkdirSync(dirname(destPath), { recursive: true });
  const nodeReadable = Readable.fromWeb(
    res.body as unknown as Parameters<typeof Readable.fromWeb>[0],
  );
  await pipeline(nodeReadable, createWriteStream(destPath));
};

export async function runSetupChrome(
  opts: {
    local?: string;
    checkOnly?: boolean;
    force?: boolean;
    platform?: NodeJS.Platform;
    arch?: string;
    manifestUrl?: string;
    fetchFn?: typeof fetch;
    downloadZip?: (url: string, destZip: string) => Promise<void>;
    log?: (line: string) => void;
  } = {},
): Promise<SetupChromeResult> {
  const local = opts.local ?? LOCAL;
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const checkOnly = opts.checkOnly ?? false;
  const force = opts.force ?? false;
  const fetchFn = opts.fetchFn ?? fetch;
  const log = opts.log ?? console.log;

  const current = findChromeHeadlessShell({ local, platform, arch });
  if (checkOnly && force) {
    return {
      ...current,
      ok: false,
      checkOnly: true,
      downloaded: false,
      error: "cannot combine --check and --force",
    };
  }
  if (checkOnly) {
    return {
      ...current,
      ok: current.installed,
      checkOnly: true,
      downloaded: false,
    };
  }
  if (current.installed && !force) {
    log(
      `chrome-headless-shell already installed${current.version ? ` (${current.version})` : ""}: ${current.binaryPath}`,
    );
    return {
      ...current,
      ok: true,
      checkOnly: false,
      downloaded: false,
    };
  }

  const toolsDir = dirname(current.installDir);
  mkdirSync(toolsDir, { recursive: true });
  const stageDir = join(toolsDir, `.chrome-headless-shell.${process.pid}.stage`);
  const zipPath = join(toolsDir, `.chrome-headless-shell.${process.pid}.zip.part`);
  const backupDir = join(toolsDir, `.chrome-headless-shell.${process.pid}.old`);

  try {
    rmSync(stageDir, { recursive: true, force: true });
    rmSync(zipPath, { force: true });
    const target = await resolveChromeDownloadUrl({
      platform,
      arch,
      manifestUrl: opts.manifestUrl,
      fetchFn,
    });
    log(`downloading chrome-headless-shell ${target.version} (${target.platformTag})...`);
    if (opts.downloadZip) {
      await opts.downloadZip(target.url, zipPath);
    } else {
      await downloadToFile(target.url, zipPath, fetchFn);
    }
    await extractChromeHeadlessZip(zipPath, stageDir, {
      platformTag: target.platformTag,
      platform,
    });
    const stagedBin = join(stageDir, chromeBinaryName(platform));
    if (!existsSync(stagedBin)) {
      throw new Error(`Extracted archive did not contain ${chromeBinaryName(platform)}`);
    }
    writeFileSync(join(stageDir, ".version"), `${target.version}\n`, "utf8");

    rmSync(backupDir, { recursive: true, force: true });
    const hadExisting = existsSync(current.installDir);
    if (hadExisting) {
      renameWithRetrySync(current.installDir, backupDir);
    }
    try {
      renameWithRetrySync(stageDir, current.installDir);
    } catch (swapErr) {
      if (hadExisting && existsSync(backupDir) && !existsSync(current.installDir)) {
        renameWithRetrySync(backupDir, current.installDir);
      }
      throw swapErr;
    }
    try {
      rmSync(backupDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
    log(`installed chrome-headless-shell ${target.version} into ${current.installDir}`);
    return {
      installed: true,
      binaryPath: current.binaryPath,
      installDir: current.installDir,
      version: target.version,
      platformTag: target.platformTag,
      ok: true,
      checkOnly: false,
      downloaded: true,
    };
  } catch (err) {
    return {
      ...findChromeHeadlessShell({ local, platform, arch, probeVersion: false }),
      ok: false,
      checkOnly: false,
      downloaded: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      rmSync(stageDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    } catch {}
    try {
      rmSync(zipPath, { force: true, maxRetries: 6, retryDelay: 50 });
    } catch {}
  }
}

if (import.meta.main) {
  const argv = cliArgs(HELP, ["--check", "--force", "--json"], 0);
  const checkOnly = argv.includes("--check");
  const force = argv.includes("--force");
  const asJson = argv.includes("--json");
  if (checkOnly && force) {
    console.error("cannot combine --check and --force (--help for everything)");
    process.exit(2);
  }
  const log = asJson ? (line: string) => console.error(line) : console.log;
  const result = await runSetupChrome({ checkOnly, force, log });
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (checkOnly) {
    if (result.installed) {
      console.log(
        `chrome-headless-shell ok${result.version ? ` (${result.version})` : ""}: ${result.binaryPath}`,
      );
    } else {
      console.log(`chrome-headless-shell missing: ${result.binaryPath}\nnext: bun run setup:chrome`);
    }
  } else if (!result.ok) {
    console.error(`setup:chrome failed: ${result.error ?? "unknown error"}`);
  }
  process.exit(result.ok ? 0 : 1);
}
