import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openFilm } from "../../packages/live-studio/src/film.mjs";
import { openVoice } from "../../packages/live-studio/src/voice.mjs";
import { beats } from "../beats.ts";
import { runAssemble } from "../voice/assemble.ts";

let film: string;
const read = (file: string) => JSON.parse(readFileSync(join(film, file), "utf8"));
const write = (file: string, value: unknown) =>
  writeFileSync(join(film, file), JSON.stringify(value));
const starts = (words: { s: number }[]) => words.map((w) => w.s);
const mapStarts = () =>
  starts(read("renders/live/voice_map.json").lines.flatMap((l: { words: [] }) => l.words));

const record = (file: string, second: number) => {
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=duration=${second + 2}`, join(film, file)],
    { encoding: "utf8" },
  );
  expect(made.status).toBe(0);
  write(`${file}.words.json`, {
    dur: second + 2,
    words: [
      { w: "one.", s: 0.1, e: 0.5 },
      { w: "two", s: second, e: second + 0.5 },
      { w: "three.", s: second + 1, e: second + 1.5 },
    ],
  });
};

const useTake = (id: string) => write("src/edit.json", { ...read("src/edit.json"), takes: [{ id }] });

beforeEach(async () => {
  film = mkdtempSync(join(tmpdir(), "built-words-"));
  for (const dir of ["src/timeline", "voice/takes", "voice/try"])
    mkdirSync(join(film, dir), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "export {};\n");
  write("package.json", { "live-studio": { timingTimeline: "src/timeline/timing.json" } });
  write("src/edit.json", { end: 6, takes: [{ id: "01" }], beats: {} });
  write("src/timeline/timing.json", { speeds: [{ from: 4, to: 5, rate: 2 }] });
  write("src/timeline/audio.json", { narration: "narration", beds: [], sfx: [] });
  record("voice/takes/01.wav", 2);
  await runAssemble({ cwd: film, args: [] });
});

afterEach(() => rmSync(film, { recursive: true, force: true }));

test("with Studio open, a new takes row leaves the voice map on the sound the film still has", async () => {
  const heard: string[] = [];
  let mapped = () => {};
  const studio = openFilm(film, {
    send: (event: string) => {
      heard.push(event);
      if (event === "voice") mapped();
    },
  });
  try {
    studio.start();
    record("voice/takes/02.wav", 4);
    const remapped = new Promise<void>((done) => (mapped = done));
    useTake("02");
    await remapped;
    expect(mapStarts()).toEqual([0.1, 2, 3]);
  } finally {
    studio.stop();
  }

  await runAssemble({ cwd: film, args: [] });

  expect(mapStarts()).toEqual([0.1, 4, 5]);
  expect(starts(read("src/built.words.json").words)).toEqual([0.1, 2, 3]);
}, 60_000);

test("Studio's 'use this take' on a built picture keeps its words and its length", async () => {
  record("voice/try/01_slow.wav", 7);

  const swapped = await openVoice(film, read("package.json")["live-studio"]).useTry({
    takeId: "01",
    tryFile: "01_slow.wav",
  });

  expect(swapped.error).toBeUndefined();
  expect(mapStarts()).toEqual([0.1, 7, 8]);
  expect(starts(read("src/built.words.json").words)).toEqual([0.1, 2, 3]);
  expect(read("src/edit.json").end).toBe(6);
}, 60_000);

test("with no voice map, a take that is not on the sound is not mapped, and assembling says the words are lost", async () => {
  rmSync(join(film, "renders/live/voice_map.json"));
  record("voice/takes/02.wav", 4);
  useTake("02");

  const studio = openFilm(film, { send: () => {} });
  studio.start();
  studio.stop();
  expect(existsSync(join(film, "renders/live/voice_map.json"))).toBe(false);

  const assembled = await runAssemble({ cwd: film, args: ["--clips"] });

  expect(assembled.unkept).toMatch(/voice_map\.json/);
  expect(existsSync(join(film, "src/built.words.json"))).toBe(false);
}, 60_000);

test("words that cannot be placed in scene seconds are still kept, and beats fit will not guess them", async () => {
  write("choices.json", { narration: { set: "off" } });
  record("voice/takes/02.wav", 4);
  useTake("02");

  await runAssemble({ cwd: film, args: [] });

  expect(starts(read("src/built.words.json").voice)).toEqual([0.1, 2, 3]);
  expect(() => beats(["fit", "renders/live/voice_map.json"], film)).toThrow(/built\.words\.json/);
}, 60_000);
