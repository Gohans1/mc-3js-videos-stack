import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileLayerTiming } from "../../packages/live-studio/src/layer-timing.mjs";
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
    "built.json",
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
  beats(["fit", "built.json", "new.json"], film);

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
  beats(["fit", "built.json", "new.json"], film);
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

  beats(["fit", "built.json", "new.json"], film);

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
  beats(["fit", "built.json", "new.json"], film);
  expect(readFileSync(timingFile(), "utf8")).toBe(once[0]!);
  expect(
    JSON.stringify(JSON.parse(readFileSync(join(film, "src/timeline/audio.json"), "utf8"))),
  ).toBe(once[1]!);
});

test("fit --pin lands a chosen scene second on a chosen heard second", () => {
  beats(["fit", "built.json", "new.json", "--pin", "9=7"], film);

  const clock = compileTiming(timing(), 20);
  expect(clock.outputAt(9)).toBeCloseTo(7, 2);
  expect(clock.outputAt(11)).toBeCloseTo(9.1, 2);
});

test("fit refuses a pin that is not scene=heard and leaves timing.json alone", () => {
  const before = readFileSync(timingFile(), "utf8");

  expect(() => beats(["fit", "built.json", "new.json", "--pin", "9"], film)).toThrow(/scene=heard/);
  expect(readFileSync(timingFile(), "utf8")).toBe(before);
});
