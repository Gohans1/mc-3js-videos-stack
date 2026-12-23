import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const SOUND = join(resolve(import.meta.dirname, "../.."), "scripts/sound");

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
      SOUND,
    ],
    { cwd: dir, encoding: "utf8", timeout: 90_000 },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [
    [0, 2],
    [1, 1],
  ]);
});
