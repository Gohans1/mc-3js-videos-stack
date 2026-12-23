import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { planVoicePlacements, unalignedTakes } from "../src/voice-map.mjs";

const makeWav = (file, seconds = 1.5) => {
  const rate = 8000;
  const samples = Math.max(1, Math.round(rate * seconds));
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  writeFileSync(file, buf);
};

test("planVoicePlacements supports explicit gap and edit.voice.gap while preserving default 0.4s spacing", () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-placements-"));
  try {
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "voice/takes"), { recursive: true });
    const wav1 = join(dir, "voice/takes/t1.wav");
    const wav2 = join(dir, "voice/takes/t2.wav");
    makeWav(wav1, 1.5);
    makeWav(wav2, 1.0);
    writeFileSync(
      `${wav1}.words.json`,
      JSON.stringify({ dur: 1.5, words: [{ w: "first", s: 0, e: 1.0 }] }),
    );
    writeFileSync(
      `${wav2}.words.json`,
      JSON.stringify({ dur: 1.0, words: [{ w: "second", s: 0, e: 0.8 }] }),
    );
    const writeEdit = (voice = {}) =>
      writeFileSync(
        join(dir, "src/edit.json"),
        JSON.stringify({ voice, takes: [{ id: "t1" }, { id: "t2" }], beats: {}, end: 5 }),
      );

    writeEdit();
    expect(planVoicePlacements(dir, { strict: true })[1].start).toBe(1.6);
    expect(planVoicePlacements(dir, { strict: true, gap: 0.05 })[1].start).toBe(1.05);
    expect(planVoicePlacements(dir, { strict: true, gap: 0.25 })[1].start).toBe(1.45);

    writeEdit({ gap: 0.08 });
    expect(planVoicePlacements(dir, { strict: true })[1].start).toBe(1.08);
    expect(planVoicePlacements(dir, { strict: true, gap: 0.05 })[1].start).toBe(1.05);

    expect(() => planVoicePlacements(dir, { strict: true, gap: -0.1 })).toThrow(/gap/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("takes with no word timings stop assembly once, naming every one and the command that aligns them", () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-words-"));
  try {
    mkdirSync(join(dir, "src"));
    mkdirSync(join(dir, "voice/takes"), { recursive: true });
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({ takes: ["01", "02", "03"].map((id) => ({ id, text: "Hi." })) }),
    );
    for (const id of ["01", "02", "03"]) writeFileSync(join(dir, `voice/takes/${id}.mp3`), "mp3");
    writeFileSync(
      join(dir, "voice/takes/02.mp3.words.json"),
      JSON.stringify({ dur: 1, words: [{ w: "Hi.", s: 0, e: 0.5 }] }),
    );
    expect(unalignedTakes(dir).map((x) => x.id)).toEqual(["01", "03"]);
    expect(() => planVoicePlacements(dir, { strict: true, fallbackSecondsOf: () => 1 })).toThrow(
      /2 takes have no word timings \(01, 03\): bun run voice:align/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
