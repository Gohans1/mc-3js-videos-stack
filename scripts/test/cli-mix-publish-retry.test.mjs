import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const SOUND = join(ROOT, "scripts/sound");

test("mix.py publish retries transient locked-file PermissionError and reports locked path on exhaustion", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mix-publish-retry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2 }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ voice: false, beds: [], sfx: [] }));

  const pyTest = `
import sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import mix

mix.time.sleep = lambda _s: None
orig_replace = Path.replace

dst_a = Path("renders/a.mp4")
dst_b = Path("renders/draft.mp4")
dst_a.write_bytes(b"old-a")
dst_b.write_bytes(b"old-b")

with tempfile.TemporaryDirectory() as tmp:
    scratch = Path(tmp)
    src_a = scratch / "a.mp4"
    src_b = scratch / "b.mp4"
    src_a.write_bytes(b"new-a")
    src_b.write_bytes(b"new-b")
    attempts = {"b": 0}
    def transient_replace(self, target):
        if Path(target).name == "draft.mp4" and attempts["b"] < 3:
            attempts["b"] += 1
            raise PermissionError(13, "Access is denied")
        return orig_replace(self, target)
    Path.replace = transient_replace
    try:
        mix.publish([(src_a, dst_a), (src_b, dst_b)], scratch)
    finally:
        Path.replace = orig_replace
    assert attempts["b"] == 3, attempts
    assert dst_a.read_bytes() == b"new-a"
    assert dst_b.read_bytes() == b"new-b"

with tempfile.TemporaryDirectory() as tmp:
    scratch = Path(tmp)
    src_a = scratch / "a.mp4"
    src_b = scratch / "b.mp4"
    src_a.write_bytes(b"new2-a")
    src_b.write_bytes(b"new2-b")
    def always_locked(self, target):
        if Path(target).name == "draft.mp4":
            err = PermissionError(13, "Access is denied")
            err.winerror = 5
            raise err
        return orig_replace(self, target)
    Path.replace = always_locked
    try:
        try:
            mix.publish([(src_a, dst_a), (src_b, dst_b)], scratch)
            raise AssertionError("expected PermissionError")
        except PermissionError as e:
            assert "draft.mp4" in str(e), str(e)
    finally:
        Path.replace = orig_replace
    assert dst_a.read_bytes() == b"new-a", "expected rollback"
    assert dst_b.read_bytes() == b"new-b"
`;
  const res = spawnSync("python", ["-c", pyTest, SOUND], { cwd: dir, encoding: "utf8", timeout: 15_000 });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(readFileSync(join(dir, "renders/draft.mp4"), "utf8"), "new-b");
});
