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
const MEDIA_DIR = resolve(SCRIPTS_DIR, "media");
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

  test("media/audio_sdk.py suppresses stdin, retries PermissionError without overwrite, and unlink failures do not mask errors", () => {
    const dir = makeTemp("w12-py-");
    const py = `
import json, subprocess, sys
from pathlib import Path

sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})
sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
import audio_sdk
import compute_mc_peaks
import fs_utils

root = Path(${JSON.stringify(dir)})
fs_utils.time.sleep = lambda _s: None
audio_sdk.os.name = "nt"

calls = []
def fake_run(cmd, **kwargs):
    calls.append({"cmd": cmd, "stdin_devnull": kwargs.get("stdin") is subprocess.DEVNULL})
    Path(cmd[-1]).write_bytes(b"RIFF-TEST")
    return subprocess.CompletedProcess(cmd, 0)

audio_sdk.subprocess.run = fake_run

orig_rename = Path.rename
rename_state = {"attempts": 0}
def flaky_rename(self, dst):
    if self.parent.name.startswith("audio-replay-"):
        rename_state["attempts"] += 1
        if rename_state["attempts"] < 3:
            raise PermissionError(13, "AV lock")
    return orig_rename(self, dst)

Path.rename = flaky_rename
out = root / "replayed.wav"
try:
    audio_sdk.replay_audio(["-v", "error", "-i", "in.wav", "-c:a", "pcm_s16le", str(out)], wavex=False)
finally:
    Path.rename = orig_rename

overwrite_blocked = False
try:
    audio_sdk.replay_audio(["-i", "in.wav", str(out)], wavex=False)
except FileExistsError:
    overwrite_blocked = True

direct_exists_state = {"attempts": 0}
def counting_rename(self, dst):
    direct_exists_state["attempts"] += 1
    raise FileExistsError(17, "exists")

Path.rename = counting_rename
direct_exists_raised = False
try:
    fs_utils.rename_with_retry(root / "src.wav", out, attempts=5, delay_s=0)
except FileExistsError:
    direct_exists_raised = True
finally:
    Path.rename = orig_rename

orig_replace = Path.replace
orig_unlink = Path.unlink
def fail_replace(self, dst):
    raise PermissionError(13, "replace locked")
def fail_unlink(self, missing_ok=False):
    raise PermissionError(13, "unlink locked")

Path.replace = fail_replace
Path.unlink = fail_unlink
fs_exc_name = None
try:
    fs_utils.write_text_atomic(root / "a.txt", "hi", pending=root / "a.txt.tmp")
except Exception as exc:
    fs_exc_name = type(exc).__name__

orig_os_replace = compute_mc_peaks.os.replace
compute_mc_peaks.os.replace = lambda _s, _d: (_ for _ in ()).throw(PermissionError(13, "os replace locked"))
peaks_exc_name = None
try:
    compute_mc_peaks.write_atomic(root / "p.json", {"x": 1})
except Exception as exc:
    peaks_exc_name = type(exc).__name__
finally:
    Path.replace = orig_replace
    Path.unlink = orig_unlink
    compute_mc_peaks.os.replace = orig_os_replace

print(json.dumps({
    "cmd": calls[0]["cmd"],
    "stdin_devnull": calls[0]["stdin_devnull"],
    "rename_attempts": rename_state["attempts"],
    "out_bytes": out.read_bytes().decode("ascii"),
    "overwrite_blocked": overwrite_blocked,
    "direct_exists_raised": direct_exists_raised,
    "direct_exists_attempts": direct_exists_state["attempts"],
    "fs_exc_name": fs_exc_name,
    "peaks_exc_name": peaks_exc_name,
    "replay_dirs": [p.name for p in root.glob("audio-replay-*")],
}))
`;
    const res = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 15_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      cmd: string[];
      stdin_devnull: boolean;
      rename_attempts: number;
      out_bytes: string;
      overwrite_blocked: boolean;
      direct_exists_raised: boolean;
      direct_exists_attempts: number;
      fs_exc_name: string;
      peaks_exc_name: string;
      replay_dirs: string[];
    };
    expect(parsed.stdin_devnull).toBe(true);
    expect(parsed.cmd).toContain("-nostdin");
    expect(parsed.rename_attempts).toBe(3);
    expect(parsed.out_bytes).toBe("RIFF-TEST");
    expect(parsed.overwrite_blocked).toBe(true);
    expect(parsed.direct_exists_raised).toBe(true);
    expect(parsed.direct_exists_attempts).toBe(1);
    expect(parsed.fs_exc_name).toBe("PermissionError");
    expect(parsed.peaks_exc_name).toBe("PermissionError");
    expect(parsed.replay_dirs).toEqual([]);
  }, 20_000);
});
