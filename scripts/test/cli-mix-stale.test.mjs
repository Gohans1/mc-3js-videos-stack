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

test("listen's kept stems are made again when a sound or ffmpeg is another one", { timeout: 600_000 }, (t) => {
  const f = film(t);
  json(join(f.dir, "vault.json"), { root: "./vault" });
  makeWav(join(f.dir, "vault/sound/b/door.wav"), { dur: 0.3, freq: 300 });
  f.audio.sfx.push({ name: "door", at: 2.5, gain: -6 });
  f.save();
  const stems = (setup = "") =>
    python(
      f.dir,
      `import hashlib, listen, mix_cache
from pathlib import Path
${setup}
_, rest, _, kept = listen.kept_stems(Path.cwd())
print(json.dumps([kept, hashlib.sha256(rest.read_bytes()).hexdigest()]))`,
    );
  const [, first] = stems();
  assert.deepEqual(stems(), [true, first]);
  silence(f.dir, "vault/sound/b/door.wav");
  const [keptWithVaultSwap, second] = stems();
  assert.equal(keptWithVaultSwap, false, "a vault sound");
  assert.notEqual(second, first);
  silence(f.dir, "sound/sfx/hit.wav");
  const [keptWithFilmSwap, third] = stems();
  assert.equal(keptWithFilmSwap, false, "a film sound");
  assert.notEqual(third, second);
  assert.equal(stems(`mix_cache.ffmpeg_version = lambda: "ffmpeg 99"`)[0], false, "another ffmpeg");
});

test("listen rebuilds stems that follow positions sampled from the scene", { timeout: 300_000 }, (t) => {
  const f = film(t);
  f.audio.sfx[1].spatial = { target: "bird" };
  f.save();
  // Scene code is not among the files the kept stems are judged by, so positions from it can have moved.
  const kept = (x) =>
    python(
      f.dir,
      `import listen, mix
from pathlib import Path
mix._runtime_spatial_samples = lambda *a, **k: ({"bird": {str(i): [${x}, 0, 0] for i in range(91)}}, {})
print(json.dumps(listen.kept_stems(Path.cwd())[3]))`,
    );
  assert.equal(kept(2), false);
  assert.equal(kept(-2), false);
});
