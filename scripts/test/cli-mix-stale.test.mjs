import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { film, json, makeWav, mix, python, reused } from "./mix-film.mjs";

// Other bytes under the same size and mtime, as a copy between two vault sounds leaves them.
const SWAP = `import struct
def swap(path, at, new):
    was = os.stat(path)
    with open(path, "r+b") as fh:
        fh.seek(at)
        fh.write(new)
    os.utime(path, ns=(was.st_atime_ns, was.st_mtime_ns))
    now = os.stat(path)
    assert (now.st_size, now.st_mtime_ns) == (was.st_size, was.st_mtime_ns)
def silence(path):
    swap(path, 44, bytes(os.path.getsize(path) - 44))
`;
const silence = (dir, path) =>
  python(dir, `${SWAP}silence(${JSON.stringify(path)})\nprint("null")`);

test("a sound swapped for another of the same size and mtime is built again", { timeout: 300_000 }, (t) => {
  const f = film(t);
  mix(f.dir);
  const before = f.bytes("sound/mix.wav");
  silence(f.dir, "sound/sfx/hit.wav");
  assert.equal(reused(mix(f.dir)), false);
  const after = f.bytes("sound/mix.wav");
  assert.notDeepEqual(after, before);
  mix(f.dir, "--fresh");
  assert.deepEqual(f.bytes("sound/mix.wav"), after);
});

test("a length is probed again for other bytes and for another ffmpeg", (t) => {
  const { dir } = film(t);
  const length = (setup = "") =>
    python(
      dir,
      `import mix, mix_cache, spawn
probes, real = [], spawn.run
def counted(cmd, **kwargs):
    if cmd[0] == "ffprobe":
        probes.append(1)
    return real(cmd, **kwargs)
spawn.run = counted
${setup}
print(json.dumps([round(mix.seconds("hit"), 3), len(probes)]))`,
    );
  assert.deepEqual(length(), [0.4, 1]);
  assert.deepEqual(length(), [0.4, 0]);
  // The header's rate halved: the same samples now last twice as long.
  python(dir, `${SWAP}swap("sound/sfx/hit.wav", 24, struct.pack("<II", 24000, 96000))\nprint("null")`);
  assert.deepEqual(length(), [0.8, 1]);
  assert.deepEqual(length(`mix_cache.ffmpeg_version = lambda: "ffmpeg 99"`), [0.8, 1]);
});

test("a cache folder removed during a mix does not stop it", (t) => {
  const got = python(
    film(t).dir,
    `import mix, mix_cache, shutil
from pathlib import Path
store = mix_cache.MixCache(Path("gone"))
store.put("a", b"x")
shutil.rmtree("gone")
store.prune()
print(json.dumps("pruned"))`,
  );
  assert.equal(got, "pruned");
});
