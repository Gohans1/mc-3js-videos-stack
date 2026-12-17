import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type ChildProcess, type spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";

import { buildLoadEvalChromeArgs, createLoadEvalProfile } from "../evals/load/profile.ts";
import { BrowserBlocked, closeActiveBrowsers, openLoggedInTab } from "../real-asset/browser.ts";
import { unzipFileInside, unzipInside } from "../real-asset/unzip.ts";
import { CliFailError as RealCastCliFailError, runRealCast } from "../real-cast.ts";
import { writeResponseToFile } from "../real-cast/setup.ts";
import { CliFailError as ShaderCliFailError, cmdSnippet } from "../shader.ts";
import { CHROME_HYGIENE_ARGV } from "../webview-profile.ts";

const ROOT = resolve(import.meta.dir, "../..");
const SCRIPTS_DIR = resolve(import.meta.dir, "..");
const MEDIA_DIR = resolve(SCRIPTS_DIR, "media");
const PYTHON = Bun.which("python") ?? Bun.which("python3") ?? "python";

const temps: string[] = [];
const makeTemp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

afterEach(async () => {
  await closeActiveBrowsers().catch(() => undefined);
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("wave11 scripts fixes", () => {
  test("unzipFileInside streams zip entries, rejects zip-slip, and cleans FDs/partials on corrupt archives", () => {
    const root = makeTemp("w11-unzip-");
    const zipPath = join(root, "pack.zip");
    const dest = join(root, "dest");
    const payload = strToU8("hello-stream-".repeat(2000));
    const stored = strToU8("stored-bytes");
    const rawZip = zipSync({
      "dir/": new Uint8Array(0),
      "dir/nested.txt": [payload, { level: 6 }],
      "stored.bin": [stored, { level: 0 }],
      "empty.txt": [new Uint8Array(0), { level: 0 }],
    });
    writeFileSync(zipPath, rawZip);

    expect(unzipInside(rawZip, "pack").map(([n]) => n)).toEqual([
      "dir/nested.txt",
      "stored.bin",
      "empty.txt",
    ]);

    const extracted = unzipFileInside(zipPath, dest, "pack.zip");
    expect(extracted).toEqual(["dir/nested.txt", "stored.bin", "empty.txt"]);
    expect(readFileSync(join(dest, "dir/nested.txt"))).toEqual(Buffer.from(payload));
    expect(readFileSync(join(dest, "stored.bin"))).toEqual(Buffer.from(stored));
    expect(readFileSync(join(dest, "empty.txt")).byteLength).toBe(0);

    const slipZip = join(root, "slip.zip");
    writeFileSync(slipZip, zipSync({ "../escaped.txt": strToU8("bad") }));
    expect(() => unzipFileInside(slipZip, join(root, "slip-dest"), "slip.zip")).toThrow(
      /points outside/,
    );
    expect(existsSync(join(root, "escaped.txt"))).toBe(false);

    const driveZip = join(root, "drive.zip");
    writeFileSync(driveZip, zipSync({ "C:/escaped-drive.txt": strToU8("bad") }));
    expect(() => unzipFileInside(driveZip, join(root, "drive-dest"), "drive.zip")).toThrow(
      /points outside/,
    );

    const dotdotZip = join(root, "dotdot.zip");
    writeFileSync(dotdotZip, zipSync({ "..valid.txt": strToU8("ok") }));
    const dotdotDest = join(root, "dotdot-dest");
    expect(unzipFileInside(dotdotZip, dotdotDest, "dotdot.zip")).toEqual(["..valid.txt"]);
    expect(readFileSync(join(dotdotDest, "..valid.txt"), "utf8")).toBe("ok");

    const truncZip = join(root, "trunc.zip");
    const large = zipSync({ "big.bin": [strToU8("A".repeat(65536)), { level: 6 }] });
    writeFileSync(truncZip, large.subarray(0, Math.floor(large.length / 2)));
    const truncDest = join(root, "trunc-dest");
    expect(() => unzipFileInside(truncZip, truncDest, "trunc.zip")).toThrow();
    expect(existsSync(join(truncDest, "big.bin"))).toBe(false);
    rmSync(truncDest, { recursive: true, force: true });
    expect(existsSync(truncDest)).toBe(false);

    const zeroZip = join(root, "zero.zip");
    writeFileSync(zeroZip, new Uint8Array(0));
    expect(() => unzipFileInside(zeroZip, join(root, "zero-dest"), "zero.zip")).toThrow(
      /invalid zip/,
    );

    const htmlZip = join(root, "bad-gateway.zip");
    writeFileSync(htmlZip, "<html>502 Bad Gateway</html>");
    expect(() => unzipFileInside(htmlZip, join(root, "html-dest"), "bad-gateway.zip")).toThrow(
      /invalid zip/,
    );

    const shortHdrZip = join(root, "short-hdr.zip");
    writeFileSync(shortHdrZip, rawZip.subarray(0, 15));
    expect(() => unzipFileInside(shortHdrZip, join(root, "short-hdr-dest"), "short-hdr.zip")).toThrow(
      /invalid zip/,
    );

    const twoEntryBytes = zipSync({
      "a.txt": [strToU8("alpha"), { level: 0 }],
      "b.txt": [strToU8("beta-payload"), { level: 0 }],
    });
    let secondLocalSig = -1;
    for (let i = 4; i + 4 <= twoEntryBytes.length; i++) {
      if (
        twoEntryBytes[i] === 0x50 &&
        twoEntryBytes[i + 1] === 0x4b &&
        twoEntryBytes[i + 2] === 0x03 &&
        twoEntryBytes[i + 3] === 0x04
      ) {
        secondLocalSig = i;
        break;
      }
    }
    expect(secondLocalSig).toBeGreaterThan(0);
    const truncSecondZip = join(root, "trunc-second.zip");
    writeFileSync(truncSecondZip, twoEntryBytes.subarray(0, secondLocalSig + 12));
    const truncSecondDest = join(root, "trunc-second-dest");
    expect(() => unzipFileInside(truncSecondZip, truncSecondDest, "trunc-second.zip")).toThrow(
      /invalid zip/,
    );
    expect(existsSync(join(truncSecondDest, "a.txt"))).toBe(false);

    const validEmptyZip = join(root, "empty-valid.zip");
    writeFileSync(validEmptyZip, zipSync({}));
    expect(unzipFileInside(validEmptyZip, join(root, "empty-valid-dest"), "empty-valid.zip")).toEqual([]);

    const corruptPayload = Uint8Array.from(
      zipSync({ "corrupt.bin": [strToU8("hello-world-".repeat(4000)), { level: 6 }] }),
    );
    const localHeaderEnd = 30 + "corrupt.bin".length;
    for (let i = localHeaderEnd + 10; i < localHeaderEnd + 40; i++) {
      corruptPayload[i] = (corruptPayload[i]! ^ 0xff) & 0xff;
    }
    const corruptZip = join(root, "corrupt-payload.zip");
    writeFileSync(corruptZip, corruptPayload);
    const corruptDest = join(root, "corrupt-dest");
    expect(() => unzipFileInside(corruptZip, corruptDest, "corrupt-payload.zip")).toThrow();
    expect(existsSync(join(corruptDest, "corrupt.bin"))).toBe(false);
    rmSync(corruptDest, { recursive: true, force: true });
    expect(existsSync(corruptDest)).toBe(false);
  });

  test("writeResponseToFile streams chunks to disk and cleans .part on size mismatch or stream error", async () => {
    const dir = makeTemp("w11-dl-");
    const okPath = join(dir, "ok.zip");
    const okStream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(strToU8("part1-"));
        ctrl.enqueue(strToU8("part2"));
        ctrl.close();
      },
    });
    await writeResponseToFile(new Response(okStream), okPath, "ok.zip", 11);
    expect(readFileSync(okPath, "utf8")).toBe("part1-part2");
    expect(readdirSync(dir).filter((f) => f.includes(".part"))).toEqual([]);

    const mismatchPath = join(dir, "bad-size.zip");
    await expect(
      writeResponseToFile(new Response("short"), mismatchPath, "bad-size.zip", 999),
    ).rejects.toThrow(/expected 999/);
    expect(existsSync(mismatchPath)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".part"))).toEqual([]);

    const errPath = join(dir, "stream-err.zip");
    const failingStream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(strToU8("partial"));
        ctrl.error(new Error("network drop"));
      },
    });
    await expect(writeResponseToFile(new Response(failingStream), errPath, "stream-err.zip")).rejects.toThrow(
      /network drop/,
    );
    expect(existsSync(errPath)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".part"))).toEqual([]);
  });

  test("real-cast.ts unlinks staged *.blender.glb when fail() runs inside try/finally", async () => {
    const dir = makeTemp("w11-cast-");
    const film = join(dir, "film");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "export {};\n");
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": {} }));

    const recipePath = join(dir, "recipe.json");
    writeFileSync(
      recipePath,
      JSON.stringify({
        tester: {
          who: "test actor",
          skin: "young_caucasian_female/young_caucasian_female.mhmat",
          assets: [],
        },
      }),
    );

    const fakeBlender = join(dir, "fake-blender.exe");
    writeFileSync(fakeBlender, "");

    const envPatch: Record<string, string> = {
      BLENDER: fakeBlender,
      MPFB_DATA: join(dir, "no-mpfb"),
      APPDATA: join(dir, "appdata"),
      XDG_CONFIG_HOME: join(dir, "xdg"),
    };
    const prevEnv = Object.fromEntries(Object.keys(envPatch).map((k) => [k, process.env[k]]));
    Object.assign(process.env, envPatch);

    const runFailingCast = async (stdout: string, stderr: string, status: number) => {
      let rawPath = "";
      let caught: unknown;
      try {
        await runRealCast(["--recipe", recipePath, "--film", film], {
          spawnSyncImpl: ((_cmd: string, args: readonly string[]) => {
            rawPath = String(args.at(-1) ?? "");
            writeFileSync(rawPath, "partial-blender-glb");
            return { pid: 1, output: [null, stdout, stderr], stdout, stderr, status, signal: null };
          }) as unknown as typeof spawnSync,
        });
      } catch (err) {
        caught = err;
      }
      return { rawPath, caught };
    };

    try {
      const missing = await runFailingCast("CAST_MISSING hair/missing_hair\n", "", 0);
      expect(missing.rawPath.endsWith(".blender.glb")).toBe(true);
      expect(missing.caught).toBeInstanceOf(RealCastCliFailError);
      expect((missing.caught as RealCastCliFailError).exitCode).toBe(1);
      expect((missing.caught as Error).message).toContain("no hair/missing_hair in MPFB's assets");
      expect(existsSync(missing.rawPath)).toBe(false);

      const crashed = await runFailingCast("", "blender crashed\n", 1);
      expect(crashed.rawPath.endsWith(".blender.glb")).toBe(true);
      expect(crashed.caught).toBeInstanceOf(RealCastCliFailError);
      expect((crashed.caught as RealCastCliFailError).exitCode).toBe(1);
      expect((crashed.caught as Error).message).toContain("Blender failed");
      expect(existsSync(crashed.rawPath)).toBe(false);
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    const castDir = join(film, "assets/public/cast");
    expect(existsSync(castDir)).toBe(true);
    expect(readdirSync(castDir).filter((f) => f.endsWith(".glb"))).toEqual([]);

    const cliRun = spawnSync(
      process.execPath,
      [join(ROOT, "scripts/real-cast.ts"), "--recipe", recipePath, "--film", film],
      {
        cwd: ROOT,
        env: { ...process.env, BLENDER: join(dir, "missing-blender.exe") },
        encoding: "utf8",
        timeout: 30_000,
      },
    );
    expect(cliRun.status).toBe(1);
    expect(cliRun.stderr).toContain("no Blender at");
  });

  test("shader.ts cmdSnippet cleans up mc-shader-snippet-* temp dir on CliFailError", () => {
    const before = new Set(
      readdirSync(tmpdir()).filter((name) => name.startsWith("mc-shader-snippet-")),
    );
    let callCount = 0;
    const fakeRunPy = (() => {
      callCount++;
      if (callCount === 1) {
        return {
          status: 0,
          stdout: JSON.stringify({ missing: [] }),
          stderr: "",
        };
      }
      return {
        status: 2,
        stdout: "",
        stderr: "bundle syntax failure",
      };
    }) as never;

    let caught: unknown;
    try {
      cmdSnippet(["waterWaveD"], fakeRunPy);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ShaderCliFailError);
    expect((caught as ShaderCliFailError).exitCode).toBe(2);
    expect((caught as Error).message).toContain("bundle syntax failure");
    const after = readdirSync(tmpdir()).filter(
      (name) => name.startsWith("mc-shader-snippet-") && !before.has(name),
    );
    expect(after).toEqual([]);
  });

  test("real-asset/browser.ts handles detached spawn error event cleanly and releases lock", async () => {
    const dir = makeTemp("w11-browser-err-");
    const fakeChrome = join(dir, "chrome.exe");
    writeFileSync(fakeChrome, "");
    const profileDir = join(dir, "profile");

    let caught: unknown;
    try {
      await openLoggedInTab("https://example.test", {
        chrome: fakeChrome,
        port: 59992,
        profileDir,
        spawnImpl: (() => {
          const child = Object.assign(new EventEmitter(), {
            pid: undefined,
            exitCode: null as number | null,
            unref() {
              return child;
            },
            kill() {
              return true;
            },
          }) as unknown as ChildProcess;
          queueMicrotask(() => {
            child.emit("error", Object.assign(new Error("spawn EACCES"), { code: "EACCES" }));
          });
          return child;
        }) as unknown as typeof spawn,
        fetchImpl: (() => Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch,
        upPollAttempts: 3,
        pollIntervalMs: 10,
        shutdownTimeoutMs: 10,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BrowserBlocked);
    expect((caught as Error).message).toContain("failed to start Chrome");
    expect((caught as Error).message).toContain("EACCES");
    expect(existsSync(`${profileDir}.launch.lock`)).toBe(false);
  });

  test("media/fs_utils.py and compute_mc_peaks.py retry PermissionError and unlink .tmp on failure", () => {
    const dir = makeTemp("w11-py-atomic-");
    const py = `
import json, os, sys
from pathlib import Path

sys.path.insert(0, ${JSON.stringify(MEDIA_DIR)})
sys.path.insert(0, ${JSON.stringify(SCRIPTS_DIR)})
import fs_utils
import compute_mc_peaks

root = Path(${JSON.stringify(dir)})
fs_utils.time.sleep = lambda _s: None
compute_mc_peaks.time.sleep = lambda _s: None

orig_path_replace = Path.replace
attempts = {"n": 0}
def flaky_replace(self, dst):
    if self.name.endswith(".tmp") and attempts["n"] < 2:
        attempts["n"] += 1
        raise PermissionError(13, "locked")
    return orig_path_replace(self, dst)

Path.replace = flaky_replace
ok_file = root / "ok.json"
fs_utils.write_text_atomic(ok_file, '{"ok":true}\\n', pending=root / "ok.json.tmp")
Path.replace = orig_path_replace

def always_fail_replace(self, dst):
    if self.name.endswith(".tmp"):
        raise PermissionError(13, "still locked")
    return orig_path_replace(self, dst)

Path.replace = always_fail_replace
fs_failed = False
try:
    fs_utils.write_text_atomic(root / "fail.json", '{"ok":false}\\n', pending=root / "fail.json.tmp")
except PermissionError:
    fs_failed = True
finally:
    Path.replace = orig_path_replace

orig_os_replace = os.replace
def fail_os_replace(src, dst):
    raise PermissionError(13, "locked")

compute_mc_peaks.os.replace = fail_os_replace
peaks_failed = False
try:
    compute_mc_peaks.write_atomic(root / "peaks.json", {"a": 1})
except PermissionError:
    peaks_failed = True
finally:
    compute_mc_peaks.os.replace = orig_os_replace

leftovers = sorted(p.name for p in root.glob("*.tmp"))
print(json.dumps({
    "ok_text": ok_file.read_text(encoding="utf-8").strip(),
    "retry_attempts": attempts["n"],
    "fs_failed": fs_failed,
    "peaks_failed": peaks_failed,
    "leftovers": leftovers,
}))
`;
    const res = spawnSync(PYTHON, ["-B", "-c", py], { encoding: "utf8", timeout: 10_000 });
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      ok_text: string;
      retry_attempts: number;
      fs_failed: boolean;
      peaks_failed: boolean;
      leftovers: string[];
    };
    expect(parsed.ok_text).toBe('{"ok":true}');
    expect(parsed.retry_attempts).toBe(2);
    expect(parsed.fs_failed).toBe(true);
    expect(parsed.peaks_failed).toBe(true);
    expect(parsed.leftovers).toEqual([]);
  });

  test("evals/load/profile.ts creates PID-tagged dirs, sweeps dead-PID/aged legacy dirs, and adds CHROME_HYGIENE_ARGV", () => {
    const root = makeTemp("w11-load-prof-");
    const nowMs = 2_000_000_000;
    const deadDir = join(root, "load_eval_999991_dead");
    const liveDir = join(root, "load_eval_999992_live");
    const staleLegacy = join(root, "load_eval_oldlegacy");
    const freshLegacy = join(root, "load_eval_freshlegacy");
    const unrelated = join(root, "other_999991_keep");

    for (const d of [deadDir, liveDir, staleLegacy, freshLegacy, unrelated]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "lock"), "1");
    }
    const staleDate = new Date(nowMs - 20 * 60 * 1000);
    utimesSync(staleLegacy, staleDate, staleDate);
    const freshDate = new Date(nowMs - 2 * 60 * 1000);
    utimesSync(freshLegacy, freshDate, freshDate);

    const created = createLoadEvalProfile({
      tempDir: root,
      pid: 999992,
      isAlive: (pid) => pid === 999992,
      now: () => nowMs,
    });

    expect(existsSync(created)).toBe(true);
    expect(created).toContain("load_eval_999992_");
    expect(existsSync(deadDir)).toBe(false);
    expect(existsSync(staleLegacy)).toBe(false);
    expect(existsSync(liveDir)).toBe(true);
    expect(existsSync(freshLegacy)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);

    const argv = buildLoadEvalChromeArgs(created);
    expect(CHROME_HYGIENE_ARGV.every((flag) => argv.includes(flag))).toBe(true);
    expect(argv).toContain(`--user-data-dir=${created}`);
  });
});
