import assert from "node:assert/strict";
import {
  chmodSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { createApi } from "../src/api.mjs";
import { buildVoiceMap } from "../src/voice-map.mjs";
import { openVoice } from "../src/voice.mjs";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const makeMp3 = (frameCount = 20) => {
  const frame = Buffer.alloc(417);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0xc0;
  return Buffer.concat(Array.from({ length: frameCount }, () => frame));
};

const makePcmWav = (durationSec, amp = 12000) => {
  const sr = 48000,
    samples = Math.round(sr * durationSec),
    buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  if (amp) {
    for (let i = 0; i < samples; i++) {
      buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sr) * amp), 44 + i * 2);
    }
  }
  return buf;
};

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-voice-test-"));
  tempDirs.push(dir);
  for (const sub of ["src", "voice/takes", "voice/try", "assets/public"])
    mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({
      voice: { lines: [[4.3, 5.155]], edits: {}, warp: [] },
      takes: [
        { id: "01", t: 4.3, text: "[low, quiet] He opens his eyes." },
        { id: "02", t: 9.2, voice: "99Hm6N8psCBzc1JwEVR2", text: "[hushed] Bare concrete." },
      ],
      beats: {},
    }),
  );
  writeFileSync(join(dir, "voice/takes/01.mp3"), Buffer.from("ID3-take-01-audio-bytes"));
  writeFileSync(
    join(dir, "voice/takes/01.mp3.words.json"),
    JSON.stringify({
      text: "He opens his eyes.",
      dur: 1.12,
      words: [
        { w: "He", s: 0.1, e: 0.25 },
        { w: "opens", s: 0.28, e: 0.56 },
        { w: "his", s: 0.58, e: 0.71 },
        { w: "eyes.", s: 0.73, e: 0.955 },
      ],
    }),
  );
  writeFileSync(join(dir, "voice/try/01_1.mp3"), Buffer.from("ID3-try-01-1-alternate-bytes"));
  writeFileSync(
    join(dir, "voice/try/01_1.mp3.words.json"),
    JSON.stringify({
      text: "He opens his eyes.",
      dur: 1.28,
      words: [{ w: "He", s: 0.08, e: 1.05 }],
    }),
  );
  return dir;
};

const makeFilmApp = (dir, voice, send = () => {}) =>
  createApi(
    {
      voice,
      sound: null,
      PUBLIC: join(dir, "assets/public"),
      LITE: join(dir, "renders/live/lite"),
      openRead: (file, range) => createReadStream(file, range),
    },
    {
      page: { dir, html: () => "<!doctype html><head></head>", error: () => null },
      events: new Set(),
      send,
    },
  );

describe("openVoice & /api/voice endpoints", () => {
  test("lists script takes with word alignment durations, unrendered status, and try takes", async () => {
    const dir = makeTempFilm();
    const app = makeFilmApp(
      dir,
      openVoice(dir, { soundSources: { narration: "assets/public/agent/full_voice.wav" } }),
    );
    const res = await app.request("/api/voice");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.narration, true);
    assert.equal(body.takes.length, 2);
    assert.deepEqual(
      {
        id: body.takes[0].id,
        file: body.takes[0].file,
        seconds: body.takes[0].seconds,
        words: body.takes[0].words,
        aligned: body.takes[0].aligned,
        tries: body.takes[0].tries,
      },
      { id: "01", file: "01.mp3", seconds: 1.12, words: 4, aligned: true, tries: ["01_1.mp3"] },
    );
    assert.equal(body.takes[1].file, null);
    assert.equal(body.takes[1].aligned, false);
  });

  test("streams voice take and try MP3s with audio/mpeg and byte-range 206 support while blocking traversal", async () => {
    const dir = makeTempFilm();
    const outside = mkdtempSync(join(tmpdir(), "studio-voice-outside-"));
    tempDirs.push(outside);
    const secretFile = join(outside, "secret.mp3");
    writeFileSync(secretFile, "outside-secret");
    try {
      symlinkSync(secretFile, join(dir, "voice/takes/leak.mp3"));
    } catch {}

    const app = makeFilmApp(dir, openVoice(dir, {}));
    const full = await app.request("/api/voice/audio/takes/01.mp3");
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("content-type"), "audio/mpeg");
    assert.equal(await full.text(), "ID3-take-01-audio-bytes");

    const ranged = await app.request("/api/voice/audio/try/01_1.mp3", {
      headers: { range: "bytes=0-11" },
    });
    assert.equal(ranged.status, 206);
    assert.equal(await ranged.text(), "ID3-try-01-1");

    for (const bad of [
      "/api/voice/audio/takes/..%2F..%2Fsrc%2Fedit.json",
      "/api/voice/audio/other/01.mp3",
      "/api/voice/audio/takes/leak.mp3",
      "/api/voice/audio/takes/missing.mp3",
    ]) {
      assert.equal((await app.request(bad)).status, 404, `expected 404 for ${bad}`);
    }

    const juncDir = makeTempFilm();
    rmSync(join(juncDir, "voice/try"), { recursive: true, force: true });
    symlinkSync(outside, join(juncDir, "voice/try"), "junction");
    assert.equal(openVoice(juncDir, {}).audioFile("try", "secret.mp3"), null);
  });

  test("swaps a try take into voice/takes non-destructively (backing up original) and rejects mismatched IDs", async () => {
    const dir = makeTempFilm();
    const validTryMp3 = makeMp3(12);
    writeFileSync(join(dir, "voice/try/01_1.mp3"), validTryMp3);
    const sent = [];
    const app = makeFilmApp(dir, openVoice(dir, {}), (e) => sent.push(e));

    const bad = await app.request("/api/voice/use-try", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ takeId: "02", tryFile: "01_1.mp3" }),
    });
    assert.equal(bad.status, 400);

    const ok = await app.request("/api/voice/use-try", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ takeId: "01", tryFile: "01_1.mp3" }),
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.takes[0].seconds, 1.28);
    assert.ok(body.takes[0].tries.includes("01_orig.mp3"));
    assert.ok(sent.includes("voice"));

    const swappedAudio = await app.request("/api/voice/audio/takes/01.mp3");
    assert.deepEqual(Buffer.from(await swappedAudio.arrayBuffer()), validTryMp3);
  });

  test("computes accurate MP3 duration from MPEG Layer III headers when .words.json is absent", async () => {
    const dir = makeTempFilm();
    const id3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0x0a, ...Buffer.alloc(10)]);
    writeFileSync(join(dir, "voice/takes/02.mp3"), Buffer.concat([id3, makeMp3(20)]));

    const take02 = openVoice(dir, {})
      .read()
      .takes.find((t) => t.id === "02");
    assert.equal(take02.file, "02.mp3");
    assert.equal(take02.aligned, false);
    assert.equal(take02.seconds, 0.521);
  });

  test("useTry clears stale .words.json on unaligned tries, handles .mp3<->.wav swaps cleanly, and reassembles full_voice.wav", async () => {
    const dir = makeTempFilm();
    mkdirSync(join(dir, "assets/public/agent"), { recursive: true });
    writeFileSync(join(dir, "assets/public/agent/full_voice.wav"), makePcmWav(6.0, 0));
    writeFileSync(join(dir, "voice/try/01_unaligned.mp3"), makeMp3(20));
    writeFileSync(join(dir, "voice/try/01_alt.wav"), makePcmWav(0.8, 16000));
    writeFileSync(
      join(dir, "voice/try/01_alt.wav.words.json"),
      JSON.stringify({
        dur: 0.8,
        words: [
          { w: "He", s: 0.05, e: 0.25 },
          { w: "wakes.", s: 0.3, e: 0.72 },
        ],
      }),
    );

    let assembleCalls = 0;
    const voice = openVoice(
      dir,
      { soundSources: { narration: "assets/public/agent/full_voice.wav" } },
      { onAssemble: () => assembleCalls++ },
    );

    const afterUnaligned = await voice.useTry({ takeId: "01", tryFile: "01_unaligned.mp3" });
    assert.equal(afterUnaligned.takes[0].aligned, false);
    assert.equal(afterUnaligned.takes[0].words, 0);
    assert.equal(afterUnaligned.takes[0].seconds, 0.521);
    assert.equal(existsSync(join(dir, "voice/takes/01.mp3.words.json")), false);
    assert.ok(afterUnaligned.takes[0].tries.includes("01_orig.mp3"));

    const afterWav = await voice.useTry({ takeId: "01", tryFile: "01_alt.wav" });
    assert.equal(afterWav.takes[0].file, "01.wav");
    assert.equal(afterWav.takes[0].aligned, true);
    assert.equal(existsSync(join(dir, "voice/takes/01.mp3")), false);
    assert.ok(assembleCalls >= 2);

    const vmap = JSON.parse(readFileSync(join(dir, "renders/live/voice_map.json"), "utf8"));
    assert.equal(vmap.lines[0].text, "He wakes.");
    assert.ok(vmap.peaks.some((p) => p > 0.1));

    writeFileSync(join(dir, "voice/try/01_long.wav"), makePcmWav(2.2, 14000));
    writeFileSync(
      join(dir, "voice/try/01_long.wav.words.json"),
      JSON.stringify({
        dur: 2.2,
        words: [
          { w: "He", s: 0.1, e: 0.4 },
          { w: "slowly", s: 0.5, e: 1.2 },
          { w: "wakes.", s: 1.3, e: 2.05 },
        ],
      }),
    );
    const afterLong = await voice.useTry({ takeId: "01", tryFile: "01_long.wav" });
    assert.deepEqual(afterLong.swapped, {
      takeId: "01",
      prevStart: 4.25,
      prevEnd: 5.05,
      prevSpokenStart: 4.3,
      prevSpokenEnd: 4.97,
      nextStart: 4.2,
      nextEnd: 6.4,
    });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")).voice.lines, [
      [4.3, 6.25],
    ]);

    writeFileSync(join(dir, "voice/try/01_corrupt.wav"), Buffer.from("NOT-A-VALID-WAV-FILE"));
    const failed = await voice.useTry({ takeId: "01", tryFile: "01_corrupt.wav" });
    assert.equal(failed.status, 500);
    assert.equal(buildVoiceMap(dir).lines[0].text, "He slowly wakes.");

    writeFileSync(join(dir, "voice/takes/02.wav"), makePcmWav(0.9, 12000));
    writeFileSync(
      join(dir, "voice/takes/02.wav.words.json"),
      JSON.stringify({
        dur: 0.9,
        words: [
          { w: "Bare", s: 0.05, e: 0.4 },
          { w: "stone.", s: 0.45, e: 0.8 },
        ],
      }),
    );
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({
        end: 8,
        voice: { lines: [], edits: {}, warp: [] },
        takes: [
          { id: "01", text: "First." },
          { id: "02", text: "Bare stone." },
        ],
        beats: {},
      }),
    );
    await voice.useTry({ takeId: "01", tryFile: "01_alt.wav" });
    const radioSwap = await voice.useTry({ takeId: "01", tryFile: "01_long.wav" });
    assert.equal(voice.ownEditWrite(), true);
    assert.deepEqual(
      radioSwap.swappedSpans.map(({ takeId, prevStart, prevEnd, nextStart, nextEnd }) => ({
        takeId,
        prevStart,
        prevEnd,
        nextStart,
        nextEnd,
      })),
      [
        { takeId: "01", prevStart: 0, prevEnd: 0.8, nextStart: 0, nextEnd: 2.2 },
        { takeId: "02", prevStart: 1.2, prevEnd: 2.1, nextStart: 2.6, nextEnd: 3.5 },
      ],
    );

    writeFileSync(join(dir, "voice/try/01_unaligned.wav"), makePcmWav(0.8, 12000));
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({
        end: 8,
        takes: [
          { id: "01", text: "Unaligned first." },
          { id: "02", text: "Aligned second." },
        ],
        beats: {},
      }),
    );
    await voice.useTry({ takeId: "01", tryFile: "01_unaligned.wav" });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")).voice.lines, [
      [0, 0.8],
      [1.25, 2.0],
    ]);

    writeFileSync(join(dir, "voice/try/02_corrupt.wav"), Buffer.from("NOT-A-VALID-WAV-FILE"));
    assert.equal((await voice.useTry({ takeId: "02", tryFile: "02_corrupt.wav" })).status, 500);
    assert.equal(existsSync(join(dir, "voice/try/02_orig.wav")), false);

    try {
      symlinkSync(join(dir, "voice/takes/02.wav"), join(dir, "voice/try/02_sym.wav"));
      assert.equal(voice.audioFile("try", "02_sym.wav"), null);
    } catch {}

    rmSync(join(dir, "assets/public/agent/full_voice.wav"), { force: true });
    const activeBeforePre = readFileSync(join(dir, "voice/takes/02.wav"));
    assert.equal((await voice.useTry({ takeId: "02", tryFile: "02_corrupt.wav" })).status, 422);
    assert.equal(Buffer.compare(readFileSync(join(dir, "voice/takes/02.wav")), activeBeforePre), 0);
  });

  test("openVoice ignores symlinked .words.json sidecars and invalidates cached read() on edit or try changes", () => {
    const dir = makeTempFilm();
    const outside = mkdtempSync(join(tmpdir(), "voice-outside-words-"));
    try {
      const extWords = join(outside, "02.words.json");
      writeFileSync(
        extWords,
        JSON.stringify({ dur: 9.9, words: [{ w: "Injected", s: 0.1, e: 0.9 }] }),
      );
      writeFileSync(join(dir, "voice/takes/02.mp3"), makeMp3(20));
      let linked = false;
      try {
        symlinkSync(extWords, join(dir, "voice/takes/02.mp3.words.json"));
        linked = true;
      } catch {
        linked = false;
      }

      const voice = openVoice(dir, {});
      const first = voice.read();
      const take02 = first.takes.find((t) => t.id === "02");
      if (linked) {
        assert.equal(take02.aligned, false);
        assert.equal(take02.words, 0);
      }
      assert.equal(voice.read(), first);

      writeFileSync(join(dir, "voice/try/02_fresh.mp3"), makeMp3(20));
      const afterTry = voice.read();
      assert.notEqual(afterTry, first);
      assert.ok(afterTry.takes.find((t) => t.id === "02").tries.includes("02_fresh.mp3"));
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("syncEditVoiceLines cleans up temp .part files and warns when edit.json sync fails", async () => {
    const dir = makeTempFilm();
    mkdirSync(join(dir, "assets/public/agent"), { recursive: true });
    for (const f of [
      "voice/takes/01.mp3",
      "voice/takes/01.mp3.words.json",
      "voice/try/01_1.mp3",
      "voice/try/01_1.mp3.words.json",
    ])
      rmSync(join(dir, f), { force: true });
    writeFileSync(join(dir, "assets/public/agent/full_voice.wav"), makePcmWav(1.0, 0));
    writeFileSync(join(dir, "voice/takes/01.wav"), makePcmWav(0.4, 0));
    writeFileSync(join(dir, "voice/try/01_1.wav"), makePcmWav(0.6, 0));
    const editPath = join(dir, "src/edit.json");
    writeFileSync(
      editPath,
      JSON.stringify({
        end: 0.1,
        voice: { lines: [], edits: {}, warp: [] },
        takes: [{ id: "01", t: 0.5, text: "Hello." }],
        beats: {},
      }),
    );

    const origWarn = console.warn,
      warnings = [];
    console.warn = (...args) => warnings.push(args.map(String).join(" "));
    try {
      const voice = openVoice(dir, {});
      const srcDir = join(dir, "src");
      chmodSync(
        process.platform === "win32" ? editPath : srcDir,
        process.platform === "win32" ? 0o444 : 0o555,
      );
      try {
        const res = await voice.useTry({ takeId: "01", tryFile: "01_1.wav" });
        assert.equal(res.error, undefined);
      } finally {
        chmodSync(
          process.platform === "win32" ? editPath : srcDir,
          process.platform === "win32" ? 0o666 : 0o755,
        );
      }
      assert.deepEqual(
        readdirSync(srcDir).filter((f) => f.endsWith(".part")),
        [],
      );
      if (process.platform === "win32" || process.getuid?.() !== 0) {
        assert.ok(warnings.some((w) => /edit\.json/i.test(w)));
      }
    } finally {
      console.warn = origWarn;
    }
  });
});
