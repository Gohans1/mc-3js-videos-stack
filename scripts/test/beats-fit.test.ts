import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileLayerTiming } from "../../packages/live-studio/src/layer-timing.mjs";
import { TimingTimeline } from "../../packages/live-studio/src/contract.ts";
import { openTimelineFile } from "../../packages/live-studio/src/timeline_file.mjs";
import { compileTiming } from "../../packages/live-studio/src/timing.mjs";
import { beats } from "../beats";

let film: string;
const timingFile = () => join(film, "src/timeline/timing.json");
const timing = () => JSON.parse(readFileSync(timingFile(), "utf8"));
const writeJson = (file: string, value: unknown) =>
  writeFileSync(join(film, file), JSON.stringify(value));
const words = (rows: [string, number, number][]) => rows.map(([w, s, e]) => ({ w, s, e }));

beforeEach(() => {
  film = mkdtempSync(join(tmpdir(), "beats-fit-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeJson("package.json", { "live-studio": { timingTimeline: "src/timeline/timing.json" } });
  writeJson("src/edit.json", { end: 20 });
  writeJson("src/timeline/timing.json", {
    speeds: [{ from: 0, to: 5, rate: 2 }],
    cuts: [{ from: 18, to: 19 }],
  });
  writeJson(
    "src/built.words.json",
    words([
      ["So,", 1, 1.3],
      ["when", 3, 3.3],
      ["boss", 3.35, 3.7],
      ["came.", 3.8, 4.2],
      ["He", 7, 7.2],
      ["hid.", 7.25, 7.8],
      ["Then", 11, 11.3],
      ["left.", 11.4, 12],
    ]),
  );
  writeJson(
    "new.json",
    words([
      ["So,", 0.8, 1.05],
      ["when", 2.2, 2.45],
      ["boss", 2.5, 2.8],
      ["came.", 2.85, 3.2],
      ["He", 5.6, 5.8],
      ["hid.", 5.85, 6.3],
      ["Then", 9.1, 9.35],
      ["left.", 9.4, 9.9],
    ]),
  );
});

afterEach(() => rmSync(film, { recursive: true, force: true }));

test("fit retimes the built picture so every phrase starts on its new word, and reruns change nothing", () => {
  beats(["fit", "new.json"], film);

  const clock = compileTiming(timing(), 20);
  for (const [scene, heard] of [
    [1, 0.8],
    [3, 2.2],
    [7, 5.6],
    [11, 9.1],
    [12, 9.9],
  ] as const)
    expect(clock.outputAt(scene)).toBeCloseTo(heard, 2);
  expect(timing().cuts).toEqual([{ from: 18, to: 19 }]);
  expect(compileLayerTiming(timing(), 20, "voice").outputAt(7)).toBe(7);

  const once = readFileSync(timingFile(), "utf8");
  beats(["fit", "new.json"], film);
  expect(readFileSync(timingFile(), "utf8")).toBe(once);
});

test.each([
  ["a longer", 1.4],
  ["a shorter", 0.8],
])("after %s take every lane ends with the film and rows stay on their picture moments", (_, k) => {
  const old = compileTiming(timing(), 20);
  const ownClock = {
    base: { speeds: [], freezes: [], cuts: [{ from: old.duration, to: 20 }], gaps: [] },
    changes: [],
  };
  writeJson("src/timeline/timing.json", {
    ...timing(),
    layerKinds: { text: ownClock, sfx: ownClock, audio: ownClock, voice: ownClock },
  });
  writeJson("package.json", {
    "live-studio": {
      timingTimeline: "src/timeline/timing.json",
      soundTimeline: "src/timeline/audio.json",
    },
  });
  const narration = { at: 0, length: 12, name: "narration" };
  writeJson("src/timeline/audio.json", {
    narration: "narration",
    beds: [
      { name: "office", from: 0, to: old.outputAt(7) },
      { name: "hall", from: old.outputAt(7), to: old.duration, gainKeys: [{ t: 0, gain: -20 }] },
    ],
    sfx: [narration],
  });
  const take = JSON.parse(readFileSync(join(film, "new.json"), "utf8")) as { s: number; e: number }[];
  writeJson("new.json", take.map((w) => ({ ...w, s: w.s * k, e: w.e * k })));

  beats(["fit", "new.json"], film);

  const picture = compileTiming(timing(), 20);
  for (const kind of ["text", "overlays", "adjustment", "audio", "sfx", "voice"] as const)
    expect(compileLayerTiming(timing(), 20, kind).duration).toBeLessThanOrEqual(picture.duration + 1e-6);
  const last = picture.duration - 0.01;
  for (const kind of ["voice", "audio"] as const)
    expect(compileLayerTiming(timing(), 20, kind).sourceAt(last)).toBeCloseTo(last, 6);
  for (const kind of ["text", "sfx"] as const) {
    const lane = compileLayerTiming(timing(), 20, kind);
    for (const scene of [7, 19.5]) {
      const row = old.outputAt(scene);
      expect(lane.visible(row)).toBe(true);
      expect(lane.outputAt(row)).toBeCloseTo(picture.outputAt(scene), 6);
    }
  }
  const audio = JSON.parse(readFileSync(join(film, "src/timeline/audio.json"), "utf8"));
  expect(audio.beds[0].to).toBeCloseTo(picture.outputAt(7), 6);
  expect(audio.beds[1].from).toBeCloseTo(picture.outputAt(7), 6);
  expect(audio.beds[1].to).toBeCloseTo(picture.duration, 6);
  expect(audio.sfx).toEqual([narration]);

  const once = [readFileSync(timingFile(), "utf8"), JSON.stringify(audio)];
  beats(["fit", "new.json"], film);
  expect(readFileSync(timingFile(), "utf8")).toBe(once[0]!);
  expect(
    JSON.stringify(JSON.parse(readFileSync(join(film, "src/timeline/audio.json"), "utf8"))),
  ).toBe(once[1]!);
});

const closingWord = () => {
  for (const [file, s, e] of [
    ["src/built.words.json", 19, 19.5],
    ["new.json", 19.9, 20.9],
  ] as const) {
    const list = JSON.parse(readFileSync(join(film, file), "utf8"));
    writeJson(file, [...list, { w: "Run.", s, e }]);
  }
};

test.each([
  ["a short closing phrase", []],
  ["a --pin just before the end", ["--pin", "19.4=20.8"]],
])("with %s the take's last word still ends inside the picture", (_, pins) => {
  closingWord();

  const said = beats(["fit", "new.json", ...pins], film);

  const picture = compileTiming(timing(), 20);
  expect(picture.outputAt(19.5)).toBeCloseTo(20.9, 2);
  const voice = compileLayerTiming(timing(), 20, "voice");
  expect(voice.sourceAt(20.85)).toBeCloseTo(20.85, 6);
  expect(voice.visible(20.85)).toBe(true);
  expect(said).not.toContain("WARN");
});

test("fit warns when the picture ends before the take's last word", () => {
  closingWord();

  const said = beats(["fit", "new.json", "--pin", "19.4=19.9"], film);

  expect(compileTiming(timing(), 20).duration).toBeLessThan(20.9);
  expect(said).toMatch(/WARN .*last word ends at 20\.90? s/);
});

test("fit refuses a --pin past the picture's end and leaves timing.json alone", () => {
  const before = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "new.json", "--pin", "25=12"], film)).toThrow(
    /--pin 25=12 is past/,
  );
  expect(readFileSync(timingFile(), "utf8")).toBe(before);
});

test("fit counts every narration clip left to replace", () => {
  writeJson("src/timeline/audio.json", {
    narration: "vo",
    sfx: [
      { at: 0, length: 3.5, name: "vo" },
      { at: 4, length: 2.25, name: "vo" },
      { at: 5, length: 9, name: "door" },
    ],
  });

  const said = beats(["fit", "new.json"], film);

  expect(said).toContain("2 narration clips");
  expect(said).toContain("5.75 s");
});

test("fit skips a blank word in the words file", () => {
  const list = JSON.parse(readFileSync(join(film, "src/built.words.json"), "utf8"));
  writeJson("src/built.words.json", [...list.slice(0, 2), { w: " ", s: 3.31, e: 3.34 }, ...list.slice(2)]);

  beats(["fit", "new.json"], film);

  expect(compileTiming(timing(), 20).outputAt(11)).toBeCloseTo(9.1, 2);
});

test("fit --pin lands a chosen scene second on a chosen heard second", () => {
  beats(["fit", "new.json", "--pin", "9=7"], film);

  const clock = compileTiming(timing(), 20);
  expect(clock.outputAt(9)).toBeCloseTo(7, 2);
  expect(clock.outputAt(11)).toBeCloseTo(9.1, 2);
});

test("fit refuses a pin that is not scene=heard and leaves timing.json alone", () => {
  const before = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "new.json", "--pin", "9"], film)).toThrow(/scene=heard/);
  expect(readFileSync(timingFile(), "utf8")).toBe(before);
});

const silentWav = (seconds: number) => {
  const data = seconds * 16000;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(data, 40);
  return wav;
};

const playOnFilm = (file: string) => {
  const scene = JSON.parse(readFileSync(join(film, "src/built.words.json"), "utf8"));
  rmSync(join(film, "src/built.words.json"));
  const picture = compileTiming(timing(), 20);
  const heard = scene.map((w: { w: string; s: number; e: number }) => ({
    w: w.w,
    s: picture.outputAt(w.s),
    e: picture.outputAt(w.e),
  }));
  writeJson("src/timeline/timing.json", {
    ...timing(),
    layerKinds: { voice: { base: { speeds: [], freezes: [], cuts: [], gaps: [] }, changes: [] } },
  });
  mkdirSync(join(film, "renders/live"), { recursive: true });
  mkdirSync(join(film, "assets/public/agent"), { recursive: true });
  writeFileSync(join(film, "assets/public/agent/full_voice.wav"), silentWav(20));
  writeJson(file, { lines: [{ s: heard[0].s, e: heard.at(-1).e, text: "take", words: heard }] });
};

test("fit takes what the picture was built to from the film, so a newer take still lands after a first fit", () => {
  playOnFilm("renders/live/voice_map.json");
  beats(["fit", "new.json"], film);
  const newer = JSON.parse(readFileSync(join(film, "new.json"), "utf8"));
  writeJson(
    "newer.json",
    newer.map((w: { w: string; s: number; e: number }) => ({ w: w.w, s: w.s * 1.2, e: w.e * 1.2 })),
  );

  beats(["fit", "newer.json"], film);

  const clock = compileTiming(timing(), 20);
  for (const [scene, heard] of [
    [1, 0.96],
    [7, 6.72],
    [11, 10.92],
  ] as const)
    expect(clock.outputAt(scene)).toBeCloseTo(heard, 1);
});

test("fit will not take the words from a film that already plays the new take", () => {
  playOnFilm("renders/live/voice_map.json");
  const before = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "renders/live/voice_map.json"], film)).toThrow(/built\.words\.json/);
  expect(readFileSync(timingFile(), "utf8")).toBe(before);
  expect(existsSync(join(film, "src/built.words.json"))).toBe(false);
});

test("fit sends a film whose picture follows beat cues to beats voice", () => {
  writeJson("src/beats.json", { lines: [], words: [], times: {} });
  const before = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "new.json"], film)).toThrow(/beats voice/);
  expect(readFileSync(timingFile(), "utf8")).toBe(before);
});

test("fit takes a new take that says what the film says and then more", () => {
  playOnFilm("renders/live/voice_map.json");
  const said = JSON.parse(readFileSync(join(film, "renders/live/voice_map.json"), "utf8")).lines[0].words;
  writeJson("longer.json", [...said, ...said.slice(-2).map((w: { w: string; s: number; e: number }) => ({ w: w.w, s: w.s + 4, e: w.e + 4 }))]);

  beats(["fit", "longer.json"], film);

  const kept = JSON.parse(readFileSync(join(film, "src/built.words.json"), "utf8")).words;
  expect(kept.map((w: { s: number }) => w.s)).toEqual([1, 3, 3.35, 3.8, 7, 7.25, 11, 11.4]);
  expect(compileTiming(timing(), 20).outputAt(11)).toBeCloseTo(said[6].s, 2);
});

type Clip = [at: number, start: number, length: number, extra?: Record<string, unknown>];

const layOnFilm = (clips: Clip[]) => {
  const take = JSON.parse(readFileSync(join(film, "new.json"), "utf8"));
  mkdirSync(join(film, "renders/live"), { recursive: true });
  mkdirSync(join(film, "assets/public/agent"), { recursive: true });
  writeFileSync(join(film, "assets/public/agent/full_voice.wav"), silentWav(30));
  writeJson("renders/live/voice_map.json", {
    lines: [{ s: take[0].s, e: take.at(-1).e, text: "take", words: take }],
  });
  writeJson("src/timeline/audio.json", {
    narration: "narration",
    beds: [{ name: "hall", from: 0, to: 12 }],
    sfx: clips.map(([at, start, length, extra]) => ({ name: "narration", at, start, length, ...extra })),
  });
};

const files = () =>
  ["src/timeline/timing.json", "src/timeline/audio.json"].map((f) => readFileSync(join(film, f), "utf8"));

test.each([
  ["a second cut out of the narration", [[0, 0, 4], [4, 5, 25]] as Clip[], 4.6, 8.1],
  ["the later part moved half a second on", [[0, 0, 4], [4.5, 4, 26]] as Clip[], 6.1, 9.6],
])("after %s the phrases start where the clips play them, twice the same", (_, clips, he, then) => {
  layOnFilm(clips);

  const said = beats(["fit", "new.json"], film);

  expect(said).not.toContain("WARN");
  const clock = compileTiming(timing(), 20);
  expect(clock.outputAt(3)).toBeCloseTo(2.2, 2);
  expect(clock.outputAt(7)).toBeCloseTo(he, 2);
  expect(clock.outputAt(11)).toBeCloseTo(then, 2);

  const once = files();
  beats(["fit", "new.json"], film);
  expect(files()).toEqual(once);
});

test("a word a hand cut removed is named, is not an anchor, and the phrase starts on its next word", () => {
  layOnFilm([[0, 0, 5.5], [5.5, 5.84, 24]]);

  const said = beats(["fit", "new.json"], film);

  expect(said).toMatch(/WARN 1 of 8 words .*not heard.*"He".*voice:assemble --clips/s);
  expect(compileTiming(timing(), 20).outputAt(7.25)).toBeCloseTo(5.51, 2);
});

test.each([
  ["a muted clip", { muted: true }, undefined],
  ["narration switched off", {}, { narration: { set: "off" } }],
])("%s moves no word: the picture follows it and only a WARN says it is silent", (_, extra, choices) => {
  layOnFilm([[0, 0, 30, extra]]);
  if (choices) writeJson("choices.json", choices);

  const said = beats(["fit", "new.json"], film);

  expect(said).toMatch(/WARN 8 of 8 words .*muted/);
  expect(said).not.toContain("voice:assemble --clips");
  expect(compileTiming(timing(), 20).outputAt(11)).toBeCloseTo(9.1, 2);
});

test("words the take adds after the picture's end are counted, and the end it names keeps them", () => {
  const take = JSON.parse(readFileSync(join(film, "new.json"), "utf8"));
  const added = "And that is how he won.".split(" ").map((w, i) => ({ w, s: 17 + i * 0.4, e: 17.3 + i * 0.4 }));
  writeJson("new.json", [...take, ...added]);
  layOnFilm([[0, 0, 30]]);

  const said = beats(["fit", "new.json"], film);

  expect(said).toMatch(/WARN 6 of 14 words .*after the picture's end.*last word ends at 19\.3/s);
  const end = Number(said.match(/"end" in src\/edit\.json to (\d+(\.\d+)?)/)![1]);
  writeJson("src/edit.json", { end });
  expect(beats(["fit", "new.json"], film)).not.toContain("WARN");
  expect(compileTiming(timing(), end).duration).toBeGreaterThanOrEqual(19.3);
});

test("a phrase no speed can bring to its word is named with how far off it is, and the hold it suggests lands it", () => {
  for (const [file, first] of [
    ["src/built.words.json", ["So,", 0.04, 0.3]],
    ["new.json", ["So,", 0.54, 0.8]],
  ] as const) {
    const rows = JSON.parse(readFileSync(join(film, file), "utf8"));
    writeJson(file, [...words([first as unknown as [string, number, number]]), ...rows.slice(1)]);
  }

  const said = beats(["fit", "new.json"], film);

  expect(said).toMatch(/WARN .*"So,".*0\.50 s early/);
  const hold = JSON.parse(/\{"at": [^}]*\}/.exec(said)![0]);
  writeJson("src/timeline/timing.json", { ...timing(), freezes: [hold] });
  expect(beats(["fit", "new.json"], film)).not.toContain("WARN");
  expect(compileTiming(timing(), 20).outputAt(0.04)).toBeCloseTo(0.54, 1);
});

test("a speed window saved in Studio does not come back over the fit, and the fit names it", () => {
  const studio = () => openTimelineFile(film, "src/timeline/timing.json", TimingTimeline);
  const saved = studio();
  const current = saved.read()!;
  saved.write(current.version, { ...(current.data as object), speeds: [{ from: 0, to: 5, rate: 3 }] });

  const said = beats(["fit", "new.json"], film);
  studio().read();

  expect(compileTiming(timing(), 20).outputAt(7)).toBeCloseTo(5.6, 2);
  expect(said).toMatch(/timing\.json: .*saved in Studio under \/speeds/);
});

test("two stretches of lost words are each named with their own time", () => {
  layOnFilm([
    [0, 0, 2],
    [3, 3, 2],
    [8, 8, 22],
  ]);

  const said = beats(["fit", "new.json"], film);

  expect(said).toMatch(/WARN 4 of 8 words .*not heard \("when boss" at 2\.20 s[^;]*; "He hid\." at 5\.60 s/);
});

test("a refused fit leaves a value typed over a Studio save in the file", () => {
  const saved = openTimelineFile(film, "src/timeline/timing.json", TimingTimeline);
  const current = saved.read()!;
  saved.write(current.version, { ...(current.data as object), speeds: [{ from: 0, to: 5, rate: 3 }] });
  writeJson("src/timeline/timing.json", { speeds: [{ from: 0, to: 5, rate: 2 }], cuts: [] });
  const typed = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "new.json", "--pin", "9=7", "--pin", "11=6"], film)).toThrow(
    /out of order/,
  );
  expect(readFileSync(timingFile(), "utf8")).toBe(typed);
});
