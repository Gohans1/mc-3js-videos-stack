import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { SoundTimeline } from "../src/contract.ts";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));

test("SoundTimeline preserves cue, dt, and beat metadata on bed and sfx gainKeys while validating bounds", () => {
  const parsed = SoundTimeline.parse({
    beds: [
      {
        name: "bed_a",
        from: 0,
        to: 10,
        gain: -14,
        fadeIn: 0,
        fadeOut: 0,
        gainKeys: [
          { t: 0.5, gain: -22, cue: "impact", dt: -0.1, beat: "hit" },
          { t: 2.0, gain: -14, cue: "recover", dt: 0.25 },
        ],
      },
    ],
    sfx: [
      {
        name: "whoosh",
        at: 1,
        gain: -6,
        gainKeys: [{ t: 0.2, gain: -10, cue: "impact", dt: 0.05, beat: "accent" }],
      },
    ],
  });

  expect(parsed.beds[0].gainKeys).toEqual([
    { t: 0.5, gain: -22, cue: "impact", dt: -0.1, beat: "hit" },
    { t: 2.0, gain: -14, cue: "recover", dt: 0.25 },
  ]);
  expect(parsed.sfx[0].gainKeys).toEqual([
    { t: 0.2, gain: -10, cue: "impact", dt: 0.05, beat: "accent" },
  ]);

  expect(() =>
    SoundTimeline.parse({
      beds: [
        {
          name: "bed_a",
          from: 0,
          to: 10,
          gain: -14,
          fadeIn: 0,
          fadeOut: 0,
          gainKeys: [{ t: 0.5, gain: -22, cue: "" }],
        },
      ],
      sfx: [],
    }),
  ).toThrow();
});

test("SoundTimeline and check accept beds omitting fadeIn and fadeOut", () => {
  const parsed = SoundTimeline.parse({
    beds: [{ name: "bed_a", from: 0, to: 10, gain: -14 }],
    sfx: [],
  });
  expect(parsed.beds[0].fadeIn).toBeUndefined();
  expect(parsed.beds[0].fadeOut).toBeUndefined();

  const dir = mkdtempSync(join(tmpdir(), "bed-opt-fade-"));
  try {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "sound/sfx"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 5;\n");
    writeFileSync(
      join(dir, "src/edit.json"),
      JSON.stringify({ voice: { edits: {}, warp: [] }, beats: {}, end: 5 }),
    );
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        "live-studio": {
          soundTimeline: "src/timeline/audio.json",
          sfx: "sound/sfx",
          soundVault: false,
        },
      }),
    );
    const wav = Buffer.alloc(44 + 8000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 8000, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(8000, 40);
    writeFileSync(join(dir, "sound/sfx/bed_a.wav"), wav);
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, beds: [{ name: "bed_a", from: 0, to: 5, gain: -14 }], sfx: [] }),
    );
    const r = spawnSync("bun", [CHECK, "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, LIVE_PROJECT: dir },
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
