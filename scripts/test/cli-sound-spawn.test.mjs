import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const SCRIPTS = join(resolve(import.meta.dirname, "../.."), "scripts");
const SOUND = join(SCRIPTS, "sound");

test("a start the scoop shim could not make is tried once more, any other failure is not", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sound-spawn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "fake.py"),
    `import sys, pathlib
log = pathlib.Path(sys.argv[1])
log.write_text(log.read_text() + "x" if log.exists() else "x")
if len(log.read_text()) == 1:
    print(sys.argv[2], file=sys.stderr)
    sys.exit(1)
`,
  );
  const run = spawnSync(
    "python",
    [
      "-c",
      `import json, sys
sys.path.insert(0, sys.argv[1])
import spawn
from pathlib import Path
def starts(said, log):
    done = spawn.run([sys.executable, "fake.py", log, said], capture_output=True, text=True)
    return [done.returncode, len(Path(log).read_text())]
print(json.dumps([starts("Shim: Could not create process with command", "a"), starts("Invalid argument", "b")]))`,
      SCRIPTS,
    ],
    { cwd: dir, encoding: "utf8", timeout: 90_000 },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [
    [0, 2],
    [1, 1],
  ]);
});

const SHIM_FAILS_FIRST = `import os, runpy, subprocess, sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])
real, failed = subprocess.Popen, []


class FirstStartFails(real):
    def __init__(self, args, *rest, **options):
        if Path(args[0]).stem in ("ffmpeg", "ffprobe") and list(args) not in failed:
            failed.append(list(args))
            args = [sys.executable, "-c",
                    "import sys; print('Shim: Could not create process with command ' + 'x' * 900, file=sys.stderr); sys.exit(1)"]
        super().__init__(args, *rest, **options)


subprocess.Popen = FirstStartFails
`;

const FLAKY = `${SHIM_FAILS_FIRST}mix = os.path.join(sys.argv[1], "mix.py")
sys.argv = [mix, "renders/draft_video.mp4"]
try:
    runpy.run_path(mix, run_name="__main__")
finally:
    print("failed", sum("-show_packets" in args for args in failed), file=sys.stderr)
`;

test("a mix onto a video gets through every command's first start failing", { timeout: 300_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sound-spawn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders"));
  mkdirSync(join(dir, "sound/sfx"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { sfx: "sound/sfx" } }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1 }));
  writeFileSync(
    join(dir, "src/timeline/audio.json"),
    JSON.stringify({ beds: [], sfx: [{ name: "hit", at: 0.2, gain: -6 }] }),
  );
  for (const [source, out] of [
    ["sine=frequency=880:duration=0.4", "sound/sfx/hit.wav"],
    ["testsrc=s=64x64:r=24:d=1", "renders/draft_video.mp4"],
  ]) {
    const made = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source, join(dir, out)], {
      encoding: "utf8",
      timeout: 60_000,
    });
    assert.equal(made.status, 0, made.stderr);
  }
  const run = spawnSync("python", ["-c", FLAKY, SOUND], {
    cwd: dir,
    encoding: "utf8",
    timeout: 240_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(existsSync(join(dir, "renders/draft.mp4")), run.stderr);
  assert.match(run.stderr, /^failed [1-9]/m, "the picture check's packet listing failed once too");
});

test("the timestamp decode is tried once more when the shim could not start it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sound-spawn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x64:r=24:d=0.25", join(dir, "picture.ts")],
    { encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(made.status, 0, made.stderr);
  const run = spawnSync(
    "python",
    [
      "-c",
      `import json
${SHIM_FAILS_FIRST}
sys.path.insert(0, str(Path(sys.argv[1]).parent))
from review.sheet_view import decoded_picture_stamps
_, stamps = decoded_picture_stamps("picture.ts", "v:0")
print(json.dumps([len(failed), len(stamps)]))`,
      SOUND,
    ],
    { cwd: dir, encoding: "utf8", timeout: 90_000 },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [1, 6]);
});
