import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  atomicWriteJsonSync,
  atomicWriteManySync,
  atomicWriteSync,
  backupBeforeSchemaUpgrade,
  checkSchemaVersion,
  createRecoverySnapshot,
  FileLockTimeoutError,
  isLockOrTempFile,
  listRecoverySnapshots,
  lockPathFor,
  pruneRecoverySnapshots,
  restoreRecoverySnapshot,
  SchemaVersionTooNewError,
  withFileLock,
  withFileLockSync,
} from "../src/safe-fs.mjs";

const dirs = [];
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "safe-fs-test-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

describe("atomicWriteSync & atomicWriteJsonSync", () => {
  test("writes atomically, leaves zero temp files, and retries transient Windows errors", () => {
    const dir = makeDir();
    const target = join(dir, "nested/cam.json");
    let attempts = 0;
    atomicWriteJsonSync(
      target,
      [{ t: 0, p: [0, 1, 2], l: [0, 1, 0] }],
      {
        _rename: (src, dest) => {
          attempts++;
          if (attempts < 3) {
            const err = new Error("busy");
            err.code = attempts === 1 ? "EPERM" : "EBUSY";
            throw err;
          }
          const content = readFileSync(src);
          writeFileSync(dest, content);
          rmSync(src, { force: true });
        },
        baseDelayMs: 1,
      },
    );
    expect(attempts).toBe(3);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual([{ t: 0, p: [0, 1, 2], l: [0, 1, 0] }]);
    expect(readdirSync(join(dir, "nested")).filter((f) => f.includes(".tmp."))).toEqual([]);
  });

  test("cleans up temp file when rename fails permanently", () => {
    const dir = makeDir();
    const target = join(dir, "fail.json");
    writeFileSync(target, '{"ok":true}\n');
    expect(() =>
      atomicWriteSync(target, '{"ok":false}\n', {
        _rename: () => {
          const err = new Error("disk full");
          err.code = "ENOSPC";
          throw err;
        },
      }),
    ).toThrow(/disk full/);
    expect(readFileSync(target, "utf8")).toBe('{"ok":true}\n');
    expect(readdirSync(dir).filter((f) => f.includes(".tmp."))).toEqual([]);
  });
});

describe("atomicWriteManySync", () => {
  test("commits multiple files together and rolls back all changes if file #2 fails", () => {
    const dir = makeDir();
    const fileA = join(dir, "a.json");
    const fileB = join(dir, "b.json");
    const fileC = join(dir, "c.json");
    writeFileSync(fileA, '{"v":1}\n');
    writeFileSync(fileB, '{"v":1}\n');

    let count = 0;
    expect(() =>
      atomicWriteManySync(
        [
          { path: fileA, content: '{"v":2}\n' },
          { path: fileC, content: '{"created":true}\n' },
          { path: fileB, content: '{"v":2}\n' },
        ],
        {
          _rename: (src, dest) => {
            count++;
            if (count === 3) {
              const err = new Error("simulated rename failure on file #3");
              err.code = "EIO";
              throw err;
            }
            writeFileSync(dest, readFileSync(src));
            rmSync(src, { force: true });
          },
        },
      ),
    ).toThrow(/rolled back 2 file/);

    expect(readFileSync(fileA, "utf8")).toBe('{"v":1}\n');
    expect(readFileSync(fileB, "utf8")).toBe('{"v":1}\n');
    expect(existsSync(fileC)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp."))).toEqual([]);
  });
});

describe("withFileLockSync & withFileLock", () => {
  test("caps long lock filenames, supports sync re-entrancy, and releases on throw", () => {
    const dir = makeDir();
    const longTarget = join(dir, `${"timeline_segment_".repeat(6)}.json`);
    const lockPath = lockPathFor(longTarget);
    expect(lockPath.split(/[\\/]/).at(-1).length).toBeLessThanOrEqual(60);

    const out = withFileLockSync(longTarget, () => {
      expect(existsSync(lockPath)).toBe(true);
      return withFileLockSync(longTarget, () => 42);
    });
    expect(out).toBe(42);
    expect(existsSync(lockPath)).toBe(false);

    expect(() =>
      withFileLockSync(longTarget, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("recovers from stale dead-PID lock and times out on live lock", async () => {
    const dir = makeDir();
    const target = join(dir, "cam.json");
    const lockPath = lockPathFor(target);

    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 99999999,
        startedAt: new Date().toISOString(),
        host: hostname(),
        token: "dead-proc",
      }),
    );
    const recovered = withFileLockSync(target, () => "acquired", { timeoutMs: 500, quiet: true });
    expect(recovered).toBe("acquired");
    expect(existsSync(lockPath)).toBe(false);

    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
        host: hostname(),
        token: "other-holder",
      }),
    );
    let timeoutErr = null;
    try {
      await withFileLock(target, async () => "never", {
        timeoutMs: 60,
        pollMinMs: 10,
        quiet: true,
      });
    } catch (err) {
      timeoutErr = err;
    }
    expect(timeoutErr).toBeInstanceOf(FileLockTimeoutError);
    rmSync(lockPath, { force: true });
  });

  test("a stale lock is removed by one waiter at a time", async () => {
    const dir = makeDir();
    const target = join(dir, "cam.json");
    const lockPath = lockPathFor(target);
    const owner = (pid) => JSON.stringify({ pid, startedAt: new Date().toISOString(), host: hostname(), token: "x" });
    const take = () => withFileLockSync(target, () => "acquired", { timeoutMs: 60, quiet: true });

    const dead = owner(99999999);
    const id = createHash("sha256").update(dead).digest("hex").slice(0, 12);
    const guards = [0, 1].map((n) => `${lockPath}.reap.${id}.${n}`);
    expect(guards.every(isLockOrTempFile)).toBe(true);
    writeFileSync(lockPath, dead);
    writeFileSync(guards[0], owner(process.pid));
    expect(take).toThrow(FileLockTimeoutError);
    writeFileSync(guards[0], dead);
    writeFileSync(guards[1], owner(process.pid));
    expect(take).toThrow(FileLockTimeoutError);
    expect(readdirSync(dir)).toHaveLength(3);

    const older = [0, 1].map((n) => `${lockPath}.reap.${"0".repeat(12)}.${n}`);
    const takeAsync = () => withFileLock(target, async () => "acquired", { timeoutMs: 60, quiet: true });
    for (const again of [take, takeAsync]) {
      writeFileSync(lockPath, dead);
      for (const guard of [...guards, older[0]]) writeFileSync(guard, dead);
      writeFileSync(older[1], owner(process.pid));
      expect(await again()).toBe("acquired");
      expect(readdirSync(dir)).toEqual([basename(older[1])]);
    }
  });

  test("async withFileLock serializes concurrent callers cleanly", async () => {
    const dir = makeDir();
    const target = join(dir, "counter.json");
    writeFileSync(target, "0");
    await Promise.all(
      Array.from({ length: 6 }, () =>
        withFileLock(
          target,
          async () => {
            const cur = Number(readFileSync(target, "utf8"));
            await new Promise((r) => setTimeout(r, 8));
            atomicWriteSync(target, String(cur + 1));
          },
          { quiet: true },
        ),
      ),
    );
    expect(Number(readFileSync(target, "utf8"))).toBe(6);
  });

  test("withFileLock allows nested withFileLockSync without deadlock and never deletes foreign/unreadable locks on release", async () => {
    const dir = makeDir();
    const target = join(dir, "nested.json");
    const lockPath = lockPathFor(target);
    writeFileSync(target, '{"ok":true}\n');

    const res = await withFileLock(
      target,
      async () =>
        withFileLockSync(target, () => JSON.parse(readFileSync(target, "utf8")).ok, {
          timeoutMs: 250,
          quiet: true,
        }),
      { timeoutMs: 250, quiet: true },
    );
    expect(res).toBe(true);
    expect(existsSync(lockPath)).toBe(false);

    withFileLockSync(
      target,
      () => {
        writeFileSync(lockPath, "");
      },
      { quiet: true },
    );
    expect(existsSync(lockPath)).toBe(true);
    rmSync(lockPath, { force: true });

    withFileLockSync(
      target,
      () => {
        writeFileSync(
          lockPath,
          JSON.stringify({ pid: process.pid, host: hostname(), token: "other-holder" }),
        );
      },
      { quiet: true },
    );
    expect(existsSync(lockPath)).toBe(true);
    expect(JSON.parse(readFileSync(lockPath, "utf8")).token).toBe("other-holder");
    rmSync(lockPath, { force: true });
  });
});

describe("schema version guard & backups", () => {
  test("allows pure arrays and current versions, refuses TooNew, and creates one-time upgrade .bak", () => {
    expect(checkSchemaVersion([{ t: 0 }]).status).toBe("unversioned");
    expect(checkSchemaVersion({ items: [] }).status).toBe("unversioned");
    expect(checkSchemaVersion({ $schemaVersion: 1, items: [] }).status).toBe("current");
    expect(checkSchemaVersion({ $schemaVersion: 1 }, { current: 2 }).status).toBe("upgrade");
    expect(() => checkSchemaVersion({ $schemaVersion: 99 }, { filePath: "audio.json" })).toThrow(
      SchemaVersionTooNewError,
    );

    const dir = makeDir();
    const target = join(dir, "audio.json");
    writeFileSync(target, '{"beds":[]}\n');
    const first = backupBeforeSchemaUpgrade(target, 0);
    expect(first.created).toBe(true);
    expect(readFileSync(first.path, "utf8")).toBe('{"beds":[]}\n');
    writeFileSync(target, '{"$schemaVersion":1,"beds":[]}\n');
    const second = backupBeforeSchemaUpgrade(target, 0);
    expect(second.created).toBe(false);
    expect(readFileSync(first.path, "utf8")).toBe('{"beds":[]}\n');
  });
});

describe("recovery snapshot ring", () => {
  test("creates, lists, restores (including missing files), and prunes snapshots", () => {
    const dir = makeDir();
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    const camFile = join(dir, "src/timeline/cam.json");
    const markersFile = join(dir, "src/timeline/markers.json");
    writeFileSync(camFile, '[{"t":0}]\n');

    const snap1 = createRecoverySnapshot(dir, "before-edit", [
      "src/timeline/cam.json",
      "src/timeline/markers.json",
    ]);
    writeFileSync(camFile, '[{"t":0},{"t":2}]\n');
    writeFileSync(markersFile, '{"items":[{"id":"m1","t":1}]}\n');

    const snap2 = createRecoverySnapshot(dir, "after-edit", ["src/timeline/cam.json"]);
    expect(listRecoverySnapshots(dir).map((s) => s.id)).toContain(snap1.id);
    expect(listRecoverySnapshots(dir).map((s) => s.id)).toContain(snap2.id);

    const restored = restoreRecoverySnapshot(dir, snap1.id);
    expect(restored.backupId).toBeTruthy();
    expect(readFileSync(camFile, "utf8")).toBe('[{"t":0}]\n');
    expect(existsSync(markersFile)).toBe(false);

    const pruned = pruneRecoverySnapshots(dir, 1);
    expect(pruned.kept).toBe(1);
    expect(pruned.removed).toBeGreaterThanOrEqual(2);
    expect(listRecoverySnapshots(dir)).toHaveLength(1);
  });
});
