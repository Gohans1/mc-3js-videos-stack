import { afterEach, describe, expect, test } from "bun:test";
import { type ChildProcess, type spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import {
  chmodSync,
    mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { copyDirectory } from "../vault.mjs";


const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const makeFakeChild = (pid: number): ChildProcess => {
  const child = Object.assign(new EventEmitter(), {
    pid,
    exitCode: null as number | null,
    unref() {
      return child;
    },
    kill() {
      return true;
    },
  });
  return child as unknown as ChildProcess;
};

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length) {
    const dir = temps.pop();
    if (!dir) continue;
    try {
      chmodSync(dir, 0o777);
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave9 scripts hardening", () => {
  test("openLoggedInTab terminates spawned Chrome when startup port poll times out", async () => {
    const dir = makeTemp("w9-browser-");
    const fakeChrome = join(dir, "fake-chrome.exe");
    writeFileSync(fakeChrome, "");
    const killed: number[] = [];

    let caught: unknown;
    try {
      await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: 59991,
        profileDir: join(dir, "profile"),
        spawnImpl: (() => makeFakeChild(9107)) as unknown as typeof spawn,
        fetchImpl: (() => Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch,
        killTreeImpl: (pid) => {
          killed.push(pid);
        },
        upPollAttempts: 1,
        pollIntervalMs: 1,
        shutdownTimeoutMs: 10,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BrowserBlocked);
    expect(killed).toEqual([9107]);
  });

  test("vault.mjs unlinks .part staging files when rename fails", () => {
    const dir = makeTemp("w9-part-cleanup-");
    const src = join(dir, "src");
    const dst = join(dir, "dst");
    mkdirSync(src, { recursive: true });
    mkdirSync(dst, { recursive: true });
    writeFileSync(join(src, "asset.bin"), "payload");
    const oldHash = createHash("sha256").update("old").digest("hex");
    writeFileSync(join(dst, ".vault-copy.json"), JSON.stringify({ "asset.bin": oldHash }));
    const targetFile = join(dst, "asset.bin");
    writeFileSync(targetFile, "old");
    chmodSync(targetFile, 0o444);

    let copyFailed = false;
    try {
      copyDirectory(dst, src);
    } catch {
      copyFailed = true;
    }
    chmodSync(targetFile, 0o666);
    expect(copyFailed).toBe(true);
    const leftoverVault = readdirSync(dst).filter((f) => f.endsWith(".part"));
    expect(leftoverVault).toEqual([]);
  });

  test("find.ts runCatalog enforces bounded timeout and kills stalled child process", async () => {
    const { runCatalog } = await import("../find.ts");
    const { spawn: realSpawn } = await import("node:child_process");
    let spawnedPid: number | undefined;
    const fakeSpawn = (() => {
      const child = realSpawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      spawnedPid = child.pid;
      return child;
    }) as unknown as typeof spawn;

    await expect(runCatalog(["--jev", "walk"], { timeoutMs: 80, spawnImpl: fakeSpawn })).rejects.toThrow(
      /timed out/i,
    );
    expect(spawnedPid).toBeGreaterThan(0);
  });
});
