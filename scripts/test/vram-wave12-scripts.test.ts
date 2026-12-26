import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";

import { isChildExited, stopChildProcess, waitForChromePortFile, waitOutput } from "../evals/load/cdp-helpers.ts";
import type { Tab } from "../real-asset/browser.ts";
import { fabFetchInto } from "../real-asset/fab.ts";
import {
  createWebViewProfile,
  flushPendingProfileRemovals,
  getPendingProfileRemovals,
  removeProfileDir,
} from "../webview-profile.ts";

const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave12 scripts fixes", () => {
  test("webview-profile.ts registers exit hook eagerly in createWebViewProfile and retries transient errors in flush", () => {
    const root = makeTemp("w12-wv-");
    const modUrl = new URL("../webview-profile.ts", import.meta.url).href;
    const probeCode = `
      import { rmSync } from "node:fs";
      import { createWebViewProfile, flushPendingProfileRemovals } from ${JSON.stringify(modUrl)};
      const before = process.listeners("exit").includes(flushPendingProfileRemovals);
      const dir = createWebViewProfile("w12-eager", { tempDir: ${JSON.stringify(root)}, pid: 83000, isAlive: () => true });
      const after = process.listeners("exit").includes(flushPendingProfileRemovals);
      rmSync(dir, { recursive: true, force: true });
      console.log(JSON.stringify({ before, after }));
    `;
    const probe = spawnSync(process.execPath, ["-e", probeCode], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(probe.status, probe.stderr).toBe(0);
    const parsed = JSON.parse(probe.stdout.trim()) as { before: boolean; after: boolean };
    expect(parsed.before).toBe(false);
    expect(parsed.after).toBe(true);

    const lockedDir = createWebViewProfile("w12-flush", {
      tempDir: root,
      pid: 83001,
      isAlive: (pid) => pid === 83001,
    });
    expect(
      removeProfileDir(
        lockedDir,
        () => {},
        () => {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        },
      ),
    ).toBe(false);
    expect(getPendingProfileRemovals()).toContain(lockedDir);

    const flushSleeps: number[] = [];
    let flushAttempts = 0;
    flushPendingProfileRemovals({
      sleepSync: (ms) => flushSleeps.push(ms),
      removeFn: (target) => {
        flushAttempts++;
        if (flushAttempts < 3) {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        rmSync(target, { recursive: true, force: true });
      },
    });
    expect(flushAttempts).toBe(3);
    expect(flushSleeps).toEqual([25, 50]);
    expect(existsSync(lockedDir)).toBe(false);
    expect(getPendingProfileRemovals()).not.toContain(lockedDir);

    const stillLocked = createWebViewProfile("w12-flush-perm", {
      tempDir: root,
      pid: 83002,
      isAlive: (pid) => pid === 83002,
    });
    removeProfileDir(
      stillLocked,
      () => {},
      () => {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      },
    );
    const permSleeps: number[] = [];
    flushPendingProfileRemovals({
      sleepSync: (ms) => permSleeps.push(ms),
      removeFn: () => {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      },
    });
    expect(permSleeps).toEqual([25, 50, 75, 100]);
    expect(getPendingProfileRemovals()).toContain(stillLocked);
    expect(removeProfileDir(stillLocked)).toBe(true);
  }, 20_000);

  test("fabFetchInto streams zip to disk, extracts via unzipFileInside, and cleans temp zip on error", async () => {
    const root = makeTemp("w12-fab-");
    const fakeTab = {
      evaluate: async () => ({ url: "https://fab.test/download/pack.zip" }),
    } as unknown as Tab;
    const listing = { uid: "u1", title: "Mossy Rock" };

    const meshBytes = strToU8('{"asset":{"version":"2.0"}}');
    const texBytes = strToU8("png-bytes");
    const validZip = zipSync({
      "dir/mesh.gltf": [meshBytes, { level: 6 }],
      "dir/tex.png": [texBytes, { level: 0 }],
    });
    const okFolder = join(root, "ok/asset");
    const okFiles = await fabFetchInto(
      fakeTab,
      listing,
      { name: "rock_high.zip", size: validZip.byteLength, uid: "f1" },
      okFolder,
      (async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(ctrl) {
              const mid = Math.floor(validZip.byteLength / 2);
              ctrl.enqueue(validZip.subarray(0, mid));
              ctrl.enqueue(validZip.subarray(mid));
              ctrl.close();
            },
          }),
        )) as unknown as typeof fetch,
    );
    expect(okFiles).toEqual(["dir/mesh.gltf", "dir/tex.png"]);
    expect(readFileSync(join(okFolder, "dir/mesh.gltf"))).toEqual(Buffer.from(meshBytes));
    expect(readFileSync(join(okFolder, "dir/tex.png"))).toEqual(Buffer.from(texBytes));
    expect(readdirSync(join(root, "ok")).filter((n) => n.endsWith(".zip") || n.includes(".part"))).toEqual([]);

    const badZipBytes = strToU8("<html>502 Bad Gateway</html>");
    const badFolder = join(root, "bad/asset");
    await expect(
      fabFetchInto(
        fakeTab,
        listing,
        { name: "rock_high.zip", size: badZipBytes.byteLength, uid: "f2" },
        badFolder,
        (async () => new Response(badZipBytes)) as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/invalid zip/);
    expect(readdirSync(join(root, "bad")).filter((n) => n.endsWith(".zip") || n.includes(".part"))).toEqual([]);

    const shortFolder = join(root, "short/asset");
    await expect(
      fabFetchInto(
        fakeTab,
        listing,
        { name: "rock_high.zip", size: 9999, uid: "f3" },
        shortFolder,
        (async () => new Response(strToU8("tiny"))) as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/expected 9999/);
    expect(readdirSync(join(root, "short")).filter((n) => n.endsWith(".zip") || n.includes(".part"))).toEqual([]);
  });

  test("evals/load helpers handle spawn error, signalCode exit, and port file ready", async () => {
    const root = makeTemp("w12-load-");
    const makeFakeChild = (extra: Partial<ChildProcess> = {}) =>
      Object.assign(new EventEmitter(), {
        pid: 4242,
        exitCode: null as number | null,
        signalCode: null as ChildProcess["signalCode"],
        kill() {
          return true;
        },
        ...extra,
      }) as unknown as ChildProcess;

    const errChild = makeFakeChild({ pid: undefined });
    let capturedErr: Error | null = null;
    errChild.once("error", (err) => {
      capturedErr = err;
    });
    errChild.emit("error", Object.assign(new Error("spawn EACCES"), { code: "EACCES" }));
    await expect(
      waitForChromePortFile(errChild, join(root, "missing-1/DevToolsActivePort"), {
        pollMs: 1,
        maxAttempts: 3,
        getSpawnError: () => capturedErr,
      }),
    ).rejects.toThrow(/Chrome failed to start: spawn EACCES/);

    let killCalled = false;
    await stopChildProcess(
      makeFakeChild({
        kill() {
          killCalled = true;
          return true;
        },
      }),
      { failedSpawn: true, timeoutMs: 50 },
    );
    expect(killCalled).toBe(false);

    const signaledChild = makeFakeChild({
      signalCode: "SIGKILL",
      kill() {
        killCalled = true;
        return true;
      },
    });
    expect(isChildExited(signaledChild)).toBe(true);
    await expect(
      waitForChromePortFile(signaledChild, join(root, "missing-2/DevToolsActivePort"), {
        pollMs: 1,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(/Chrome exited \(signal SIGKILL\) before listening/);
    await stopChildProcess(signaledChild, { timeoutMs: 50 });
    expect(killCalled).toBe(false);

    const portDir = join(root, "ready");
    mkdirSync(portDir, { recursive: true });
    const portFile = join(portDir, "DevToolsActivePort");
    writeFileSync(portFile, "9222\n/devtools/browser/test\n");
    const [port, path] = await waitForChromePortFile(makeFakeChild(), portFile, {
      pollMs: 1,
      maxAttempts: 3,
    });
    expect(port).toBe("9222");
    expect(path).toBe("/devtools/browser/test");

    const sigExitChild = makeFakeChild();
    const waitSig = waitOutput(sigExitChild, /ready/, 1000, "studio");
    queueMicrotask(() => {
      sigExitChild.emit("exit", null, "SIGTERM");
    });
    await expect(waitSig).rejects.toThrow(/studio exited \(SIGTERM\)/);
  });

  test("compute_mc_peaks.py reports the failed replace even when its .tmp cannot be removed", () => {
    const dir = makeTemp("w12-py-");
    const py = `
import sys
from pathlib import Path

sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
import compute_mc_peaks

def fail_replace(_src, _dst):
    raise PermissionError(13, "os replace locked")
def fail_unlink(self, missing_ok=False):
    raise PermissionError(13, "unlink locked")

compute_mc_peaks.os.replace = fail_replace
Path.unlink = fail_unlink
try:
    compute_mc_peaks.write_atomic(Path(${JSON.stringify(dir)}) / "p.json", {"x": 1})
except Exception as exc:
    print(type(exc).__name__)
`;
    const res = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 15_000 });
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout.trim()).toBe("PermissionError");
  }, 20_000);
});
