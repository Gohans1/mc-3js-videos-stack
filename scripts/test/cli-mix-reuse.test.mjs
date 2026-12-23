import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { listCompareVideos } from "../../packages/live-studio/src/compare-videos.mjs";

const SOUND = join(resolve(import.meta.dirname, "../.."), "scripts/sound");
const MIX = join(SOUND, "mix.py");

const makeWav = (path, { dur = 0.5, freq = 440 } = {}) => {
  mkdirSync(dirname(path), { recursive: true });
  const rate = 48_000;
  const n = Math.floor(rate * dur);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.3 * 32767);
    buf.writeInt16LE(s, 44 + i * 4);
    buf.writeInt16LE(s, 46 + i * 4);
  }
  writeFileSync(path, buf);
};

const json = (path, value) => writeFileSync(path, JSON.stringify(value));

const film = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mix-reuse-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  json(join(dir, "package.json"), {
    "live-studio": {
      sfx: "sound/sfx",
      soundSources: { narration: "assets/public/agent/full_voice.wav" },
      timingTimeline: "src/timeline/timing.json",
    },
  });
  json(join(dir, "src/edit.json"), { end: 3, voice: { lines: [[0.2, 1.2]] } });
  json(join(dir, "src/timeline/timing.json"), {});
  const audio = {
    narration: "narration",
    tracks: [{ id: "fx" }],
    beds: [{ name: "hum", from: 0, to: 3, gain: -20, duck: 6 }],
    sfx: [
      { name: "narration", at: 0, gain: 0, length: 1.5 },
      { name: "hit", at: 0.5, gain: -6, track: "fx" },
      { name: "hit", at: 1.5, gain: -6, rate: 1.5 },
      { name: "hit", at: 2, gain: -9, rate: 0.8 },
    ],
  };
  json(join(dir, "src/timeline/audio.json"), audio);
  makeWav(join(dir, "assets/public/agent/full_voice.wav"), { dur: 1.5, freq: 220 });
  makeWav(join(dir, "sound/sfx/hum.wav"), { dur: 1, freq: 110 });
  makeWav(join(dir, "sound/sfx/hit.wav"), { dur: 0.4, freq: 880 });
  return {
    dir,
    audio,
    save: () => json(join(dir, "src/timeline/audio.json"), audio),
    bytes: (rel) => readFileSync(join(dir, rel)),
  };
};

const mix = (dir, ...args) => {
  const run = spawnSync("python", [MIX, ...args], { cwd: dir, encoding: "utf8", timeout: 90_000 });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
const reused = (out) => /reused/.test(out);

const python = (dir, code) => {
  const head = `import json, os, sys\nsys.path.insert(0, sys.argv[1])\n`;
  const run = spawnSync("python", ["-c", head + code, SOUND], {
    cwd: dir,
    encoding: "utf8",
    timeout: 90_000,
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
};

test("unchanged sound is reused sample for sample, as --fresh would build it", { timeout: 300_000 }, (t) => {
  const f = film(t);
  const { dir } = f;
  assert.equal(reused(mix(dir)), false);
  const built = f.bytes("sound/mix.wav");
  const raw = f.bytes("sound/mix_raw.wav");
  assert.equal(reused(mix(dir)), true);
  assert.deepEqual(f.bytes("sound/mix.wav"), built);
  assert.equal(reused(mix(dir, "--fresh")), false);
  assert.deepEqual(f.bytes("sound/mix_raw.wav"), raw);
  assert.deepEqual(f.bytes("sound/mix.wav"), built);
});

test("every input that shapes the sound rebuilds it", { timeout: 600_000 }, (t) => {
  const f = film(t);
  const { dir, audio, save } = f;
  mix(dir);

  const changes = {
    "a sound file": () => makeWav(join(dir, "sound/sfx/hit.wav"), { dur: 0.4, freq: 660 }),
    "the voice file": () =>
      makeWav(join(dir, "assets/public/agent/full_voice.wav"), { dur: 1.5, freq: 330 }),
    "a moved cue": () => ((audio.sfx[1].at = 0.6), save()),
    "a cue's level": () => ((audio.sfx[1].gain = -10), save()),
    "a bed's duck": () => ((audio.beds[0].duck = 12), save()),
    "a track's level": () => ((audio.tracks[0].gain = -3), save()),
    "a muted track": () => ((audio.tracks[0].mute = true), save()),
    "a muted cue": () => ((audio.sfx[3].muted = true), save()),
    "a studio choice": () => json(join(dir, "choices.json"), { hum: { gain: 0.5 } }),
    "the timing": () =>
      json(join(dir, "src/timeline/timing.json"), { speeds: [{ from: 1, to: 2, rate: 2 }] }),
    "the film's length": () =>
      json(join(dir, "src/edit.json"), { end: 3.5, voice: { lines: [[0.2, 1.2]] } }),
  };
  let before = f.bytes("sound/mix.wav");
  for (const [what, change] of Object.entries(changes)) {
    change();
    assert.equal(reused(mix(dir)), false, `${what} changed: a rebuild`);
    const now = f.bytes("sound/mix.wav");
    assert.notDeepEqual(now, before, `${what} changed: other samples`);
    before = now;
  }
});

test("a new loudness target is applied to the reused samples", (t) => {
  const f = film(t);
  mix(f.dir);
  const loud = f.bytes("sound/mix.wav");
  f.audio.lufs = -24;
  f.save();
  mix(f.dir);
  const quiet = f.bytes("sound/mix.wav");
  assert.notDeepEqual(quiet, loud);
  mix(f.dir, "--fresh");
  assert.deepEqual(f.bytes("sound/mix.wav"), quiet);
});

test("only the clips whose own settings changed are processed again", (t) => {
  const f = film(t);
  const processed = () =>
    python(
      f.dir,
      `import mix
made = []
real = mix.process_audio
mix.process_audio = lambda *a, **k: (made.append(1), real(*a, **k))
mix.prepare_timing()
mix.build(mix.ROOT / "out.wav", mix.A["beds"], mix.A["sfx"])
print(len(made))`,
    );
  f.audio.beds.push({ ...f.audio.beds[0] });
  f.save();
  assert.equal(processed(), 3, "two beds that sound alike are one clip");
  f.audio.sfx[2].at = 1.7;
  f.save();
  assert.equal(processed(), 0);
  f.audio.sfx[2].rate = 1.25;
  f.save();
  assert.equal(processed(), 1);
});

test("another rubberband processes the stretched clips again, and no others", (t) => {
  const got = python(
    film(t).dir,
    `import mix, process, shutil
from pathlib import Path
made = []
def stand_in(source, path, settings):
    made.append(settings.get("rate"))
    shutil.copyfile(source, path)
mix.process_audio = stand_in
def stretched(tool):
    Path(tool).write_bytes(tool.encode())
    process.rubberband = lambda: tool
    made.clear()
    mix.build(mix.ROOT / "out.wav", mix.A["beds"], mix.A["sfx"])
    return sorted(made, key=str)
mix.prepare_timing()
print(json.dumps([stretched("rubberband-3"), stretched("rubberband-4")]))`,
  );
  assert.deepEqual(got, [
    [0.8, 1.5, null],
    [0.8, 1.5],
  ]);
});

test("new mixing code, ffmpeg, reverb file or sampled scene positions rebuild", (t) => {
  const f = film(t);
  makeWav(join(f.dir, "sound/room.wav"), { dur: 0.2, freq: 500 });
  const got = python(
    f.dir,
    `import mix, mix_cache
def again(sfx=None, samples=None):
    return mix.build(mix.ROOT / "out.wav", [], sfx or mix.A["sfx"], scene_samples=samples)
got = {}
again()
got["same"] = again()
stamp, version = mix_cache.code_stamp, mix_cache.ffmpeg_version
mix_cache.code_stamp = lambda path: "other"
got["code"] = again()
mix_cache.code_stamp, mix_cache.ffmpeg_version = stamp, lambda: "ffmpeg 99"
got["ffmpeg"] = again()
mix_cache.ffmpeg_version = version

wet = [{**mix.A["sfx"][1], "reverb": {"space": "sound/room.wav", "wet": 0.5}}]
again(wet)
got["reverb same"] = again(wet)
with open("sound/room.wav", "r+b") as fh:
    fh.seek(1000); fh.write(bytes(400))
mix._resolve_ir_buffers.cache_clear()
got["reverb file"] = again(wet)

heard = [{**mix.A["sfx"][1], "spatial": {"target": "bird"}}]
def at(x):
    return ({"bird": {str(i): [x, 0, 0] for i in range(91)}}, {})
again(heard, at(2))
got["scene same"] = again(heard, at(2))
got["scene moved"] = again(heard, at(-2))
print(json.dumps(got))`,
  );
  assert.deepEqual(got, {
    same: true,
    code: false,
    ffmpeg: false,
    "reverb same": true,
    "reverb file": false,
    "scene same": true,
    "scene moved": false,
  });
});

test("a sound's length is probed once per file, and the kept files stay under their bound", (t) => {
  const f = film(t);
  const got = python(
    f.dir,
    `import mix, mix_cache, spawn, wave
from pathlib import Path
probes = []
real = spawn.run
def counted(cmd, **kwargs):
    if cmd[0] == "ffprobe":
        probes.append(1)
    return real(cmd, **kwargs)
spawn.run = counted
def length():
    mix.seconds.cache_clear()
    before = len(probes)
    return [round(mix.seconds("hit"), 3), len(probes) - before]
got = {"first": length(), "again": length()}
with wave.open("sound/sfx/hit.wav", "wb") as longer:
    longer.setparams((2, 2, 48000, 0, "NONE", ""))
    longer.writeframes(bytes(38400 * 4))
got["changed"] = length()

folder = Path("kept")
mix_cache.KEEP_BYTES = 2500
store = mix_cache.MixCache(folder)
Path("blob").write_bytes(bytes(1000))
for age, name in enumerate(["c", "b", "a"]):
    store.keep(name, Path("blob"))
    os.utime(folder / name, (1_000_000 - age * 100,) * 2)
(folder / ".d.1.tmp").write_bytes(b"half")
os.utime(folder / ".d.1.tmp", (1_000,) * 2)
store.prune()
got["left"] = sorted(p.name for p in folder.iterdir())
print(json.dumps(got))`,
  );
  assert.deepEqual(got, {
    first: [0.4, 1],
    again: [0.4, 0],
    changed: [0.8, 1],
    left: ["b", "c"],
  });
});

const picture = (dir, size) => {
  const video = join(dir, "renders/draft_video.mp4");
  mkdirSync(dirname(video), { recursive: true });
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=${size}:r=24:d=3`, "-c:v", "libx264", video],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(made.status, 0, made.stderr);
  return video;
};

const BUILD = `import hashlib, mix, mix_cache, spawn, wave
from pathlib import Path
out, store = mix.ROOT / "out.wav", Path("renders/mix_cache")
def build(sfx):
    reused = mix.build(out, [], sfx)
    return [reused, hashlib.sha256(out.read_bytes()).hexdigest()]
`;

test("a kept mix or clip that is not what was written is made again", { timeout: 300_000 }, (t) => {
  const got = python(
    film(t).dir,
    `${BUILD}
cues = [mix.A["sfx"][2]]
truth = build(cues)[1]
def zeroed(data):
    return data[:len(data) // 2] + bytes(len(data) - len(data) // 2)
def cut(data):
    return data[:len(data) // 3]
got = {}
for kind in ("mix", "clip"):
    for harm in (zeroed, cut):
        [entry] = store.glob(kind + "-*")
        entry.write_bytes(harm(entry.read_bytes()))
        if kind == "clip":
            [built] = store.glob("mix-*")
            built.unlink()
        got[f"{harm.__name__} {kind}"] = [[reused, sound == truth] for reused, sound in (build(cues), build(cues))]
print(json.dumps(got))`,
  );
  const madeAgain = [
    [false, true],
    [true, true],
  ];
  assert.deepEqual(got, {
    "zeroed mix": madeAgain,
    "cut mix": madeAgain,
    "zeroed clip": madeAgain,
    "cut clip": madeAgain,
  });
});

test("nothing made from a sound that changed during the build is kept", { timeout: 300_000 }, (t) => {
  const got = python(
    film(t).dir,
    `${BUILD}
hit = Path("sound/sfx/hit.wav")
original, when = hit.read_bytes(), hit.stat().st_mtime_ns
def replace():
    with wave.open(str(hit), "wb") as other:
        other.setparams((2, 2, 48000, 0, "NONE", ""))
        other.writeframes(bytes(len(original) - 44))
def restore():
    hit.write_bytes(original)
    os.utime(hit, ns=(when, when))
def after_a_swap(owner, name, hits, cues):
    mix.CACHE.fresh = True
    truth = build(cues)[1]
    mix.CACHE.fresh = False
    for entry in store.glob("*-*"):
        entry.unlink()
    real = getattr(owner, name)
    def swapping(*args, **kwargs):
        if hits(args):
            replace()
        return real(*args, **kwargs)
    setattr(owner, name, swapping)
    build(cues)
    setattr(owner, name, real)
    restore()
    reused, sound = build(cues)
    return [reused, sound == truth]
got = {
    "while its clip is made": after_a_swap(mix, "process_audio", lambda args: True, [mix.A["sfx"][2]]),
    "while the graph runs": after_a_swap(spawn, "run", lambda args: "-/filter_complex" in args[0], [mix.A["sfx"][1]]),
}
lengths = mix_cache.MixCache(Path("lengths-store"))
def measured_while_replaced():
    replace()
    return 9.0
lengths.length(hit, measured_while_replaced)
restore()
got["while its length is probed"] = lengths.length(hit, lambda: 0.4)
print(json.dumps(got))`,
  );
  assert.deepEqual(got, {
    "while its clip is made": [false, true],
    "while the graph runs": [false, true],
    "while its length is probed": 0.4,
  });
});

test("a picture that decoded whole is not decoded again until it changes", { timeout: 600_000 }, (t) => {
  const f = film(t);
  const draw = (size) => picture(f.dir, size);
  const decodes = (...args) =>
    python(
      f.dir,
      `import runpy, subprocess
starts, real = [], subprocess.Popen
class Logged(real):
    def __init__(self, args, *rest, **options):
        starts.append(list(args))
        super().__init__(args, *rest, **options)
subprocess.Popen = Logged
mix = os.path.join(sys.argv[1], "mix.py")
sys.argv = [mix, "renders/draft_video.mp4", *${JSON.stringify(args)}]
try:
    runpy.run_path(mix, run_name="__main__")
finally:
    print(sum("-count_frames" in args for args in starts))`,
    );
  draw("64x64");
  assert.equal(decodes(), 1);
  f.audio.sfx[1].gain = -12;
  f.save();
  assert.equal(decodes(), 0, "a sound edit leaves the picture as it was");
  assert.equal(decodes("--fresh"), 1);
  const kept = join(f.dir, "renders/mix_cache");
  for (const name of readdirSync(kept).filter((n) => n.startsWith("picture-")))
    writeFileSync(join(kept, name), readFileSync(join(kept, name)).subarray(0, 20));
  assert.equal(decodes(), 1, "a damaged verdict is not trusted");
  draw("96x64");
  assert.equal(decodes(), 1, "another picture");
});

test("a picture that does not decode stops the mix before anything is replaced", (t) => {
  const f = film(t);
  const video = picture(f.dir, "64x64");
  mix(f.dir, "renders/draft_video.mp4");
  const kept = [f.bytes("renders/draft.mp4"), f.bytes("sound/mix.wav"), f.bytes("sound/mix_raw.wav")];
  const broken = readFileSync(video);
  const data = broken.indexOf("mdat") + 1000;
  broken.fill(0x55, data, data + 1500);
  writeFileSync(video, broken);
  f.audio.sfx[1].gain = -12;
  f.save();
  const run = spawnSync("python", [MIX, "renders/draft_video.mp4"], {
    cwd: f.dir,
    encoding: "utf8",
    timeout: 90_000,
  });
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /picture check failed/);
  assert.deepEqual(
    [f.bytes("renders/draft.mp4"), f.bytes("sound/mix.wav"), f.bytes("sound/mix_raw.wav")],
    kept,
  );
  assert.equal(existsSync(join(f.dir, "renders/draft.mp4")), true);
});

test("a vault sound is found by name, and the film's own file of that name replaces it", (t) => {
  const f = film(t);
  json(join(f.dir, "vault.json"), { root: "./vault" });
  makeWav(join(f.dir, "vault/sound/b/door.wav"), { dur: 0.3, freq: 300 });
  makeWav(join(f.dir, "vault/mc-sound/a/door.wav"), { dur: 0.3, freq: 600 });
  f.audio.sfx.push({ name: "door", at: 2.5, gain: -6 });
  f.save();
  const found = () =>
    python(f.dir, `import mix\nprint(json.dumps(mix.resolve_audio_sources(["door", "hit", "none"])))`);
  assert.deepEqual(found(), { door: "vault/sound/b/door.wav", hit: "sound/sfx/hit.wav", none: null });
  mix(f.dir);
  makeWav(join(f.dir, "sound/sfx/door.wav"), { dur: 0.3, freq: 900 });
  assert.equal(found().door, "sound/sfx/door.wav");
  assert.equal(reused(mix(f.dir)), false);
});

test("the mix cache never shows up as a film video", (t) => {
  const { dir } = film(t);
  mkdirSync(join(dir, "renders/mix_cache"), { recursive: true });
  writeFileSync(join(dir, "renders/draft.mp4"), "mp4");
  writeFileSync(join(dir, "renders/mix_cache/mix-0a1b.webm"), "webm");
  assert.deepEqual(
    listCompareVideos(dir).videos.map((v) => v.path),
    ["renders/draft.mp4"],
  );
});
