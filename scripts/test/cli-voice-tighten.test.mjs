import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const VOICE = resolve(import.meta.dirname, "../../dist/bin/voice.exe");
const RATE = 48_000;

const speechWithPause = (path, spans, seconds) => {
  const n = Math.floor(RATE * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const speaking = spans.some(([from, to]) => t >= from && t < to);
    buf.writeInt16LE(
      speaking ? Math.round(Math.sin(2 * Math.PI * 220 * t) * 16000) : 0,
      44 + i * 2,
    );
  }
  writeFileSync(path, buf);
};
const wavSeconds = (path) => (readFileSync(path).length - 44) / 2 / RATE;
const wavSamples = (seconds) => Math.floor(RATE * seconds);
const run = (args, cwd) => spawnSync(VOICE, ["tighten", ...args], { cwd, encoding: "utf8" });

test("a long pause between two words is cut to the kept length and the later word's timing moves with it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-"));
  try {
    speechWithPause(
      join(dir, "raw.wav"),
      [
        [0, 1],
        [1.6, 2.6],
      ],
      2.6,
    );
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({
        words: [
          { w: "hello", s: 0, e: 1 },
          { w: "world", s: 1.6, e: 2.6 },
        ],
      }),
    );

    const done = run(["raw.wav", "tight.wav", "--keep", "0.05"], dir);

    assert.equal(done.status, 0, done.stderr);
    assert.ok(Math.abs(wavSeconds(join(dir, "tight.wav")) - 2.05) < 0.03);
    const words = JSON.parse(readFileSync(join(dir, "tight.wav.words.json"), "utf8")).words;
    assert.ok(Math.abs(words[1].s - 1.05) < 0.03);
    assert.ok(Math.abs(words[1].e - words[1].s - 1) < 0.001);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("--hold keeps a longer pause after the named word while the other pauses are cut to --keep", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-hold-"));
  try {
    speechWithPause(
      join(dir, "raw.wav"),
      [
        [0, 1],
        [1.6, 2.6],
        [3.2, 4.2],
      ],
      4.2,
    );
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({
        words: [
          { w: "serious", s: 0, e: 1 },
          { w: "crime.", s: 1.6, e: 2.6 },
          { w: "Three", s: 3.2, e: 4.2 },
        ],
      }),
    );

    const done = run(["raw.wav", "tight.wav", "--keep", "0.05", "--hold", "crime=0.15"], dir);

    assert.equal(done.status, 0, done.stderr);
    const words = JSON.parse(readFileSync(join(dir, "tight.wav.words.json"), "utf8")).words;
    assert.ok(Math.abs(words[1].s - words[0].e - 0.05) < 0.03, `kept gap ${words[1].s - words[0].e}`);
    assert.ok(Math.abs(words[2].s - words[1].e - 0.15) < 0.03, `held gap ${words[2].s - words[1].e}`);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("--hold word#n holds only the n-th time the word is said", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-hold-"));
  try {
    speechWithPause(
      join(dir, "raw.wav"),
      [
        [0, 1],
        [1.6, 2.6],
        [3.2, 4.2],
      ],
      4.2,
    );
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({
        words: [
          { w: "list.", s: 0, e: 1 },
          { w: "list,", s: 1.6, e: 2.6 },
          { w: "end", s: 3.2, e: 4.2 },
        ],
      }),
    );

    const done = run(["raw.wav", "tight.wav", "--hold", "list#2=0.2"], dir);

    assert.equal(done.status, 0, done.stderr);
    const words = JSON.parse(readFileSync(join(dir, "tight.wav.words.json"), "utf8")).words;
    assert.ok(Math.abs(words[1].s - words[0].e - 0.05) < 0.03, `first list gap ${words[1].s - words[0].e}`);
    assert.ok(Math.abs(words[2].s - words[1].e - 0.2) < 0.03, `second list gap ${words[2].s - words[1].e}`);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("--hold naming a word the take does not have is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-hold-"));
  try {
    speechWithPause(join(dir, "raw.wav"), [[0, 1]], 1);
    writeFileSync(join(dir, "raw.wav.words.json"), JSON.stringify({ words: [{ w: "a", s: 0, e: 1 }] }));

    const done = run(["raw.wav", "tight.wav", "--hold", "crime=0.15"], dir);

    assert.equal(done.status, 2);
    assert.match(done.stderr, /crime/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("a take without word timings beside it is refused with the command that makes them", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-"));
  try {
    speechWithPause(join(dir, "raw.wav"), [[0, 1]], 1);

    const done = run(["raw.wav", "tight.wav"], dir);

    assert.equal(done.status, 2);
    assert.match(done.stderr, /voice:align/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("writing over the input take is refused, so the original is never lost", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-"));
  try {
    speechWithPause(join(dir, "raw.wav"), [[0, 1]], 1);
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({ words: [{ w: "a", s: 0, e: 1 }] }),
    );

    const done = run(["raw.wav", "raw.wav"], dir);

    assert.equal(done.status, 2);
    assert.match(done.stderr, /original/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("updates dur in <out>.words.json to the tightened audio length and prints the take stem in next:", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-"));
  try {
    speechWithPause(
      join(dir, "raw.wav"),
      [
        [0, 1],
        [1.6, 2.6],
      ],
      2.6,
    );
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({
        dur: 2.6,
        words: [
          { w: "hello", s: 0, e: 1 },
          { w: "world", s: 1.6, e: 2.6 },
        ],
      }),
    );

    const done = run(["raw.wav", "voice/takes/tight.wav", "--keep", "0.05"], dir);

    assert.equal(done.status, 0, done.stderr);
    const sheet = JSON.parse(readFileSync(join(dir, "voice/takes/tight.wav.words.json"), "utf8"));
    const actualDur = wavSeconds(join(dir, "voice/takes/tight.wav"));
    assert.equal(sheet.dur, Math.round(actualDur * 100) / 100);
    assert.ok(sheet.dur < 2.2);
    assert.match(done.stdout, /next: put \{"id": "tight"\} in src\/edit\.json takes/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("short words between long pauses and boundary cuts do not crash splice", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-short-"));
  try {
    const n = Math.floor(RATE * 2.2);
    const buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write("WAVEfmt ", 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(RATE, 24);
    buf.writeUInt32LE(RATE * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const amp =
        (t >= 0.002 && t < 0.5) || (t >= 1.7 && t < 2.195)
          ? 16000
          : t >= 1.1 && t < 1.115
            ? 200
            : 0;
      buf.writeInt16LE(amp ? Math.round(Math.sin(2 * Math.PI * 220 * t) * amp) : 0, 44 + i * 2);
    }
    writeFileSync(join(dir, "raw.wav"), buf);
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({
        dur: 2.2,
        words: [
          { w: "go", s: 0.002, e: 0.5 },
          { w: "to", s: 1.1, e: 1.115 },
          { w: "bed", s: 1.7, e: 2.195 },
        ],
      }),
    );

    const done = run(["raw.wav", "tight.wav", "--keep", "0.05"], dir);

    assert.equal(done.status, 0, done.stderr);
    const words = JSON.parse(readFileSync(join(dir, "tight.wav.words.json"), "utf8")).words;
    assert.equal(words.length, 3);
    assert.ok(words[1].e > words[1].s);
    assert.ok(wavSeconds(join(dir, "tight.wav")) < 1.3);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("trims leading and trailing dead air to --lead and --tail while leaving short margins untouched", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-edges-"));
  try {
    speechWithPause(join(dir, "raw.wav"), [[0.8, 1.6]], 2.4);
    writeFileSync(
      join(dir, "raw.wav.words.json"),
      JSON.stringify({ dur: 2.4, words: [{ w: "hello", s: 0.8, e: 1.6 }] }),
    );

    const trimmed = run(["raw.wav", "trimmed.wav"], dir);
    assert.equal(trimmed.status, 0, trimmed.stderr);
    const sheet = JSON.parse(readFileSync(join(dir, "trimmed.wav.words.json"), "utf8"));
    assert.ok(Math.abs(sheet.words[0].s - 0.08) < 0.03, `expected lead ~0.08, got ${sheet.words[0].s}`);
    assert.ok(Math.abs(sheet.words[0].e - 0.88) < 0.03);
    assert.ok(Math.abs(wavSeconds(join(dir, "trimmed.wav")) - 1.13) < 0.05);

    const untouched = run(["raw.wav", "untouched.wav", "--lead", "0", "--tail", "0"], dir);
    assert.equal(untouched.status, 0, untouched.stderr);
    const untouchedSheet = JSON.parse(readFileSync(join(dir, "untouched.wav.words.json"), "utf8"));
    assert.equal(untouchedSheet.words[0].s, 0.8);
    assert.ok(Math.abs(wavSeconds(join(dir, "untouched.wav")) - 2.4) < 0.02);

    speechWithPause(join(dir, "short.wav"), [[0.04, 0.54]], 0.64);
    writeFileSync(
      join(dir, "short.wav.words.json"),
      JSON.stringify({ dur: 0.64, words: [{ w: "hi", s: 0.04, e: 0.54 }] }),
    );
    const kept = run(["short.wav", "kept.wav"], dir);
    assert.equal(kept.status, 0, kept.stderr);
    assert.equal(JSON.parse(readFileSync(join(dir, "kept.wav.words.json"), "utf8")).words[0].s, 0.04);
    assert.ok(Math.abs(wavSeconds(join(dir, "kept.wav")) - 0.64) < 0.02);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

const timedTake = (dir, name, words, seconds) => {
  speechWithPause(join(dir, name), words.map(([, s, e]) => [s, e]), seconds);
  writeFileSync(
    join(dir, `${name}.words.json`),
    JSON.stringify({ words: words.map(([w, s, e]) => ({ w, s, e })) }),
  );
};

test("word ranges of several takes are joined in order, each cut inside the pause beside it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-join-"));
  try {
    timedTake(dir, "a.wav", [["first", 0, 0.5], ["wrong", 1, 2.2]], 2.2);
    timedTake(dir, "b.wav", [["bad", 0, 0.7], ["second", 1.2, 1.5]], 1.5);

    const done = run(["a.wav:0-0", "--keep", "1", "b.wav:1-1", "out.wav", "--lead", "0"], dir);

    assert.equal(done.status, 0, done.stderr);
    const [first, second] = JSON.parse(readFileSync(join(dir, "out.wav.words.json"), "utf8")).words;
    assert.deepEqual([first.w, second.w], ["first", "second"]);
    const pause = second.s - first.e;
    assert.ok(pause > 0 && pause < 1, `pause at the joint ${pause}`);
    assert.ok(Math.abs(second.e - second.s - 0.3) < 0.002);
    assert.ok(Math.abs(wavSeconds(join(dir, "out.wav")) - second.e) < 0.03);
    const pcm = readFileSync(join(dir, "out.wav"));
    const loudest = (from, to) => {
      let top = 0;
      for (let i = Math.ceil(from * RATE); i < Math.floor(to * RATE); i++)
        top = Math.max(top, Math.abs(pcm.readInt16LE(44 + i * 2)));
      return top;
    };
    assert.equal(loudest(first.e + 0.02, second.s - 0.02), 0);
    assert.ok(loudest(second.s + 0.05, second.e - 0.05) > 10000);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("a range repeated as the last piece still fades out where it is first used", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-"));
  try {
    speechWithPause(join(dir, "raw.wav"), [[0, 2]], 1.001);
    writeFileSync(join(dir, "raw.wav.words.json"), JSON.stringify({ words: [{ w: "again", s: 0, e: 1 }] }));

    const done = run(["raw.wav:0-0", "raw.wav:0-0", "out.wav"], dir);

    assert.equal(done.status, 0, done.stderr);
    const joined = readFileSync(join(dir, "out.joined.wav"));
    const seam = joined.readInt16LE(joined.length - 2 * (wavSamples(1.001) + 1));
    assert.ok(Math.abs(seam) < 1000, `the first piece ends at ${seam}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a word range the take does not have, or an output that is one of the takes, is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "tighten-join-"));
  try {
    timedTake(dir, "a.wav", [["one", 0, 0.5], ["two", 1, 1.5]], 1.5);

    const range = run(["a.wav:0-5", "out.wav"], dir);
    assert.equal(range.status, 2);
    assert.match(range.stderr, /words 0-1/);

    const over = run(["a.wav:0-0", "a.wav:1-1", "a.wav"], dir);
    assert.equal(over.status, 2);
    assert.match(over.stderr, /original/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
