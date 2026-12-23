import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SoundTimeline } from "../../packages/live-studio/src/contract.ts";
import { openFilm } from "../../packages/live-studio/src/film.mjs";
import { openTimelineFile } from "../../packages/live-studio/src/timeline_file.mjs";
import { openVoicePlayground } from "../../packages/live-studio/src/voice-playground.mjs";
import { openVoice } from "../../packages/live-studio/src/voice.mjs";
import { beats } from "../beats.ts";
import { writeVoiceMap } from "../built-words.ts";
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
  const [clip] = read("src/timeline/audio.json").sfx;
  expect(clip.start + clip.length).toBeGreaterThan(8.5);
  expect(swapped.swappedSpans).toBeUndefined();
}, 60_000);

test("Studio reads the longer clip after 'use this take' on a clip a person had saved there", async () => {
  const sound = openTimelineFile(film, "src/timeline/audio.json", SoundTimeline);
  const own = read("src/timeline/audio.json");
  for (const length of [1, own.sfx[0].length]) {
    const { version, data } = sound.read()!;
    sound.write(version, { ...data, sfx: [{ ...own.sfx[0], length }] });
  }
  record("voice/try/01_slow.wav", 7);

  await openVoice(film, read("package.json")["live-studio"]).useTry({
    takeId: "01",
    tryFile: "01_slow.wav",
  });

  const [clip] = (sound.read()!.data as { sfx: { length: number }[] }).sfx;
  expect(clip!.length).toBeGreaterThan(8);
}, 60_000);

test("'use this take' leaves a narration clip cut by hand as it is", async () => {
  const audio = read("src/timeline/audio.json");
  const cut = [{ ...audio.sfx[0], length: 1 }];
  write("src/timeline/audio.json", { ...audio, sfx: cut });
  record("voice/try/01_slow.wav", 7);

  const swapped = await openVoice(film, read("package.json")["live-studio"]).useTry({
    takeId: "01",
    tryFile: "01_slow.wav",
  });

  expect(read("src/timeline/audio.json").sfx).toEqual(cut);
  expect(swapped.swappedSpans).toHaveLength(1);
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

test("a muted narration still gives the words the picture was timed to", async () => {
  write("choices.json", { narration: { set: "off" } });
  record("voice/takes/02.wav", 4);
  useTake("02");

  await runAssemble({ cwd: film, args: [] });

  expect(starts(read("src/built.words.json").words)).toEqual([0.1, 2, 3]);
}, 60_000);

test("words that cannot be placed in scene seconds are still kept, and beats fit will not guess them", async () => {
  write("src/timeline/audio.json", { narration: "narration", beds: [], sfx: [] });
  record("voice/takes/02.wav", 4);
  useTake("02");

  await runAssemble({ cwd: film, args: [] });

  expect(starts(read("src/built.words.json").voice)).toEqual([0.1, 2, 3]);
  expect(() => beats(["fit", "renders/live/voice_map.json"], film)).toThrow(/built\.words\.json/);
}, 60_000);

test.each([
  ["no take file is newer than the sound", -60, true],
  ["a take changed after the sound was made", 60, false],
])("with the voice map gone and edit.json's lines off the plan, it is rebuilt only when %s", (_, age, rebuilt) => {
  rmSync(join(film, "renders/live/voice_map.json"));
  const split = [
    [0.1, 1],
    [2, 3.5],
  ];
  write("src/edit.json", { ...read("src/edit.json"), voice: { lines: split } });
  const sound = statSync(join(film, "assets/public/agent/full_voice.wav")).mtimeMs / 1000;
  utimesSync(join(film, "voice/takes/01.wav"), sound + age, sound + age);

  writeVoiceMap(film, join(film, "renders/live/voice_map.json"));

  expect(existsSync(join(film, "renders/live/voice_map.json"))).toBe(rebuilt);
});

test.each([
  ["an older longer take", 30, true],
  ["an older shorter take", 1, true],
  ["a longer take, with no lines listed in edit.json,", 30, false],
])("with the voice map gone, %s that was never assembled is not mapped onto the sound", (_, second, listed) => {
  rmSync(join(film, "renders/live/voice_map.json"));
  if (!listed) write("src/edit.json", { ...read("src/edit.json"), voice: undefined });
  record("voice/takes/02.wav", second);
  useTake("02");
  const sound = statSync(join(film, "assets/public/agent/full_voice.wav")).mtimeMs / 1000;
  utimesSync(join(film, "voice/takes/02.wav"), sound - 60, sound - 60);

  writeVoiceMap(film, join(film, "renders/live/voice_map.json"));

  expect(existsSync(join(film, "renders/live/voice_map.json"))).toBe(false);
});

test("switching to a take that runs past the picture says so and how to follow it", async () => {
  record("voice/try/01_slow.wav", 8);
  const conf = read("package.json")["live-studio"];

  const said = await openVoice(film, conf).useTry({ takeId: "01", tryFile: "01_slow.wav" });

  expect(said.warnings.join("\n")).toMatch(/WARN .*after the picture's end.*beats fit/);
}, 60_000);

const fadeTheClip = () => {
  const audio = read("src/timeline/audio.json");
  write("src/timeline/audio.json", { ...audio, sfx: [{ ...audio.sfx[0], fadeIn: 0.2 }] });
};

test("'use this take' says which words the saved clips lose until the resize is confirmed", async () => {
  fadeTheClip();
  record("voice/try/01_slow.wav", 7);

  const swapped = await openVoice(film, read("package.json")["live-studio"]).useTry({
    takeId: "01",
    tryFile: "01_slow.wav",
  });

  expect(swapped.warnings.join("\n")).toMatch(
    /Saved now: WARN 2 of 3 words.*not heard.*After Confirm: (?!.*not heard)/s,
  );
}, 60_000);

const applyFromPlayground = async () => {
  const conf = { soundTimeline: "src/timeline/audio.json", ...read("package.json")["live-studio"] };
  write("package.json", { "live-studio": conf });
  mkdirSync(join(film, "voice/playground/audio"), { recursive: true });
  record("voice/playground/audio/slow.wav", 7);
  const playground = openVoicePlayground({
    dir: join(film, "voice/playground"),
    project: film,
    env: {},
    voice: openVoice(film, conf),
  });
  try {
    const library = playground.forScope("project");
    const item = await library.acceptCopy(
      {
        id: "slow",
        kind: "tts",
        title: "slow",
        text: "one. two three.",
        voiceId: "v",
        voiceName: "v",
        durationSeconds: 9,
        createdAt: new Date().toISOString(),
      },
      [["audioFile", "audio", readFileSync(join(film, "voice/playground/audio/slow.wav")), "slow.wav"]],
    );

    return await library.applyToFilm({ itemId: item.id, takeId: "01" });
  } finally {
    playground.close?.();
  }
};

test("a recording applied from the playground saves its resize as a tool's, with no Confirm to ask for", async () => {
  fadeTheClip();

  const applied = await applyFromPlayground();

  const sound = openTimelineFile(film, "src/timeline/audio.json", SoundTimeline);
  expect(sound.collaboration().protected).toEqual([]);
  expect((applied.warnings ?? []).join("\n")).not.toMatch(/Confirm/);
}, 60_000);

test("a recording applied from the playground to a film with no audio timeline file switches the take", async () => {
  rmSync(join(film, "src/timeline/audio.json"));

  const applied = await applyFromPlayground();

  expect(applied.ok).toBe(true);
  expect(existsSync(join(film, "src/timeline/audio.json"))).toBe(false);
}, 60_000);
