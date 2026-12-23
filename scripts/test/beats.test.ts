import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CamTimeline } from "../../packages/live-studio/src/contract.ts";
import { openTimelineFile } from "../../packages/live-studio/src/timeline_file.mjs";
import { beats } from "../beats";

let film: string;
const lane = (name: string) => join(film, "src/timeline", name);
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));
const BEATS = {
  source: "",
  pace: { lead: 0.1, word: 0.05, syllable: 0.15, comma: 0.1, dash: 0.15, stop: 0.3, tail: 0.5 },
  lines: [
    { id: "run", text: "You run to the house.", cues: { house: "house" } },
    { id: "hide", text: "Then you hide.", cues: { hide: "hide" } },
  ],
  words: [],
  times: {},
};

beforeEach(() => {
  film = mkdtempSync(join(tmpdir(), "beats-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeJson(join(film, "src/beats.json"), BEATS);
  writeJson(join(film, "src/edit.json"), { end: 10 });
});
afterEach(() => rmSync(film, { recursive: true }));

test("a camera key that names a cue lands on that word plus its dt, and the film ends after the last word", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "run.house", dt: 0.5, p: [0, 1, 2], l: [0, 0, 0] }]);

  beats(["estimate"], film);

  const house = readJson(join(film, "src/beats.json")).times["run.house"];
  expect(readJson(lane("cam.json"))[0].t).toBeCloseTo(house + 0.5, 3);
  expect(readJson(join(film, "src/edit.json")).end).toBe(
    readJson(join(film, "src/beats.json")).times.end,
  );
});

test("a row copied with a stale time follows its cue, not the stale time", () => {
  writeJson(lane("lights.json"), { keys: [{ id: "lamp", cue: "hide.hide", t: 0 }] });

  beats(["estimate"], film);

  const hide = readJson(join(film, "src/beats.json")).times["hide.hide"];
  expect(readJson(lane("lights.json")).keys[0].t).toBeCloseTo(hide, 3);
});

test("a colour grade that names cues starts on its cue and ends on its cueTo, and an unanchored one stays put", () => {
  writeJson(lane("adjust.json"), {
    items: [
      { id: "night", name: "night", cue: "run.house", dt: 0.2, cueTo: "hide", dtTo: -0.1, from: 0, to: 1, track: 0, grade: {} },
      { id: "fixed", name: "fixed", from: 2, to: 3, track: 0, grade: {} },
    ],
  });

  beats(["estimate"], film);

  const times = readJson(join(film, "src/beats.json")).times;
  const [night, fixed] = readJson(lane("adjust.json")).items;
  expect(night.from).toBeCloseTo(times["run.house"] + 0.2, 3);
  expect(night.to).toBeCloseTo(times.hide - 0.1, 3);
  expect([fixed.from, fixed.to]).toEqual([2, 3]);
});

test("editing dt on a row that was already timed moves the row to the new dt", () => {
  writeJson(lane("audio.json"), { sfx: [{ name: "door", cue: "run.house", dt: 0 }] });
  beats(["estimate"], film);
  const audio = readJson(lane("audio.json"));
  audio.sfx[0].dt = -0.4;
  writeJson(lane("audio.json"), audio);

  beats(["retime"], film);

  const house = readJson(join(film, "src/beats.json")).times["run.house"];
  expect(readJson(lane("audio.json")).sfx[0].at).toBeCloseTo(house - 0.4, 3);
});

test("a row dragged by hand keeps its new distance from the cue when the voice changes", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "hide.hide", dt: 0, p: [0, 1, 2], l: [0, 0, 0] }]);
  beats(["estimate"], film);
  const cam = readJson(lane("cam.json"));
  cam[0].t += 0.25;
  writeJson(lane("cam.json"), cam);
  const heard = ["You", "run", "to", "the", "house", "Then", "you", "hide"].map((w, i) => ({
    w,
    s: 1 + i,
    e: 1.5 + i,
  }));
  writeJson(join(film, "heard.json"), heard);

  beats(["voice", join(film, "heard.json")], film);

  expect(readJson(lane("cam.json"))[0].t).toBeCloseTo(8.25, 3);
  expect(readJson(lane("cam.json"))[0].dt).toBeCloseTo(0.25, 3);
});

test("a row naming a cue the script does not have stops the run and names the cue", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "run.howse", p: [0, 1, 2], l: [0, 0, 0] }]);

  expect(() => beats(["estimate"], film)).toThrow(/run\.howse/);
});

test("captions are rebuilt from the words while hand-written text items stay", () => {
  writeJson(lane("text.json"), {
    items: [
      { id: "old", kind: "text", text: "stale caption", from: 0, to: 1, gen: "beats" },
      { id: "title", kind: "text", text: "MY TITLE", from: 0, to: 2 },
    ],
  });

  beats(["estimate"], film);

  const texts = readJson(lane("text.json")).items.map((it: { text: string }) => it.text);
  expect(texts).toContain("MY TITLE");
  expect(texts).not.toContain("stale caption");
  expect(texts.join(" ")).toContain("You run to");
});

test("init turns a script file into one beat line per sentence line and a reader for scene code", () => {
  rmSync(join(film, "src/beats.json"));
  writeFileSync(join(film, "script.txt"), "If bees chase you, you run.\n\nBut they are fast.\n");

  beats(["init", join(film, "script.txt")], film);

  const made = readJson(join(film, "src/beats.json"));
  expect(made.lines.map((l: { text: string }) => l.text)).toEqual([
    "If bees chase you, you run.",
    "But they are fast.",
  ]);
  expect(readFileSync(join(film, "src/beats.ts"), "utf8")).toContain("./beats.json");
});

test("init refuses to overwrite a beat sheet the film already has", () => {
  writeFileSync(join(film, "script.txt"), "One line.\n");

  expect(() => beats(["init", join(film, "script.txt")], film)).toThrow(/already/);
});

test("captions written into a text lane with no style get the subtitle preset, and a lane that chose its own keeps it", () => {
  writeJson(lane("text.json"), {
    items: [{ id: "title", kind: "text", text: "MY TITLE", from: 0, to: 2, preset: null }],
  });

  beats(["estimate"], film);

  const styled = readJson(lane("text.json"));
  expect(styled.preset).toBe("default");
  expect(styled.defaults.y).toBeCloseTo(0.762, 3);
  const caps = styled.items.filter((it: { gen?: string }) => it.gen === "beats");
  expect(caps.length).toBeGreaterThan(0);
  for (const cap of caps) expect(cap.text).not.toMatch(/[.,;!?:"“”—]/);

  const sheet = readJson(join(film, "src/beats.json"));
  sheet.lines = [
    { id: "p1", text: '"Wait: -40C; really?!" — yes.', cues: {} },
  ];
  writeJson(join(film, "src/beats.json"), sheet);
  beats(["estimate"], film);
  const punctCaps = readJson(lane("text.json")).items
    .filter((it: { gen?: string }) => it.gen === "beats")
    .map((it: { text: string }) => it.text);
  expect(punctCaps.join(" ")).toBe("Wait -40C really yes");

  writeJson(lane("text.json"), { preset: "fern", defaults: { y: 0.5 }, items: [] });

  beats(["estimate"], film);

  const own = readJson(lane("text.json"));
  expect(own.preset).toBe("fern");
  expect(own.defaults.y).toBe(0.5);
});

test("a hand-written item that takes the lane's style keeps the lane unstyled", () => {
  writeJson(lane("text.json"), {
    items: [{ id: "title", kind: "text", text: "MY TITLE", from: 0, to: 2 }],
  });

  beats(["estimate"], film);

  expect(readJson(lane("text.json")).preset).toBeUndefined();
});

test("a row whose dt reaches before the film's start is placed at 0 and named, its dt untouched", () => {
  writeJson(lane("audio.json"), { beds: [{ name: "night", cue: "run", dt: -3 }] });

  const said = beats(["estimate"], film);

  const bed = readJson(lane("audio.json")).beds[0];
  expect(bed.from).toBe(0);
  expect(bed.dt).toBe(-3);
  expect(said).toMatch(/placed at 0.*night/);
});

test("a voice that squeezes the time between two cues names the pair with both lengths", () => {
  beats(["estimate"], film);
  const { times } = readJson(join(film, "src/beats.json"));
  const roomy = times.hide - times["run.house"];
  writeJson(join(film, "heard.json"), {
    words: ["You", "run", "to", "the", "house", "Then", "you", "hide"].map((w, i) => ({
      w,
      s: i * 0.1,
      e: i * 0.1 + 0.08,
    })),
  });

  const said = beats(["voice", join(film, "heard.json")], film);

  expect(roomy).toBeGreaterThan(0.4);
  expect(said).toContain(`run.house → hide ${roomy.toFixed(2)} → 0.10 s`);
});

test("script prints the narration as one paragraph to paste into a voice generator, before any timing exists", () => {
  expect(beats(["script"], film)).toBe("You run to the house. Then you hide.");
});

test("beats voice accepts voice:cues --json and voice_map.json shape ({ lines: [{ words }] })", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "hide.hide", dt: 0, p: [0, 1, 2], l: [0, 0, 0] }]);
  const cuesPayload = {
    duration: 8.5,
    lines: [
      {
        text: "You run to the house.",
        s: 1,
        e: 5.5,
        words: ["You", "run", "to", "the", "house"].map((w, i) => ({ w, s: 1 + i, e: 1.5 + i })),
      },
      {
        text: "Then you hide.",
        s: 6,
        e: 8.5,
        words: ["Then", "you", "hide"].map((w, i) => ({ w, s: 6 + i, e: 6.5 + i })),
      },
    ],
  };
  writeJson(join(film, "cues.json"), cuesPayload);

  beats(["voice", join(film, "cues.json")], film);

  expect(readJson(lane("cam.json"))[0].t).toBeCloseTo(8, 3);
  expect(readJson(join(film, "src/beats.json")).times["run.house"]).toBeCloseTo(5, 3);
});

test("generated beats captions include active-word highlight cues aligned to text tokens", () => {
  writeJson(join(film, "src/beats.json"), {
    ...BEATS,
    lines: [{ id: "dash", text: "Wait—now run.", cues: {} }],
  });
  writeJson(lane("text.json"), { items: [] });

  beats(["estimate"], film);

  const items = readJson(lane("text.json")).items;
  expect(items.length).toBe(2);
  expect(items[0].text).toBe("Wait");
  expect(items[0].highlight).toEqual([[items[0].from, 0]]);
  expect(items[1].text).toBe("now run");
  expect(items[1].highlight).toEqual([
    [items[1].from, 0],
    [expect.any(Number), 1],
  ]);
  expect(items[1].highlight[1][0]).toBeGreaterThan(items[1].highlight[0][0]);
});

test("retime warns when cues invert timeline row order or bed from >= to", () => {
  writeJson(lane("cam.json"), [
    { id: "first", cue: "run.house", dt: 3, p: [0, 0, 0], l: [0, 0, 0] },
    { id: "second", cue: "hide.hide", dt: 0, p: [1, 0, 0], l: [0, 0, 0] },
  ]);
  writeJson(lane("audio.json"), {
    beds: [{ name: "wind", cue: "hide", dt: 1, cueTo: "hide.hide", dtTo: 0, gain: -10, fadeIn: 0, fadeOut: 0 }],
    sfx: [],
  });

  const out = beats(["estimate"], film);

  expect(out).toMatch(/order inverted/i);
  expect(out).toMatch(/cam\.json/);
  expect(out).toMatch(/wind/);
  expect(readJson(lane("cam.json")).map((r: { id: string }) => r.id)).toEqual(["second", "first"]);
});

test("retime updates cue-anchored audio gainKeys to clip-local offsets and sorts them", () => {
  writeJson(lane("audio.json"), {
    beds: [
      {
        name: "hum",
        cue: "run",
        dt: 0,
        cueTo: "end",
        dtTo: 0,
        gain: -10,
        fadeIn: 0,
        fadeOut: 0,
        gainKeys: [
          { t: 9, gain: -18, cue: "hide.hide", dt: 0.1 },
          { t: 1, gain: -6, cue: "run.house", dt: -0.2 },
        ],
      },
    ],
    sfx: [
      {
        name: "whoosh",
        cue: "run.house",
        dt: -0.5,
        gain: -4,
        gainKeys: [{ t: 0, gain: -12, cue: "hide", dt: 0 }],
      },
    ],
  });

  beats(["estimate"], film);

  const times = readJson(join(film, "src/beats.json")).times;
  const audio = readJson(lane("audio.json"));
  const bedStart = audio.beds[0].from;
  expect(audio.beds[0].gainKeys).toEqual([
    {
      t: Math.round((times["run.house"] - 0.2 - bedStart) * 1000) / 1000,
      beat: Math.round((times["run.house"] - 0.2 - bedStart) * 1000) / 1000,
      gain: -6,
      cue: "run.house",
      dt: -0.2,
    },
    {
      t: Math.round((times["hide.hide"] + 0.1 - bedStart) * 1000) / 1000,
      beat: Math.round((times["hide.hide"] + 0.1 - bedStart) * 1000) / 1000,
      gain: -18,
      cue: "hide.hide",
      dt: 0.1,
    },
  ]);
  const sfxStart = audio.sfx[0].at;
  expect(audio.sfx[0].gainKeys[0].t).toBeCloseTo(times.hide - sfxStart, 3);
});

test("a camera time saved in Studio does not come back over the retime, and the retime names it", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "hide.hide", dt: 0, p: [0, 1, 2], l: [0, 0, 0] }]);
  beats(["estimate"], film);
  const studio = () => openTimelineFile(film, "src/timeline/cam.json", CamTimeline);
  const saved = studio();
  const current = saved.read()!;
  const [key] = current.data as { t: number }[];
  saved.write(current.version, [{ ...key, t: key!.t + 0.25, p: [4, 5, 6] }]);
  const heard = ["You", "run", "to", "the", "house", "Then", "you", "hide"].map((w, i) => ({
    w,
    s: 1 + i,
    e: 1.5 + i,
  }));
  writeJson(join(film, "heard.json"), heard);

  const said = beats(["voice", join(film, "heard.json")], film);
  studio().read();

  expect(readJson(lane("cam.json"))[0].t).toBeCloseTo(8.25, 3);
  expect(readJson(lane("cam.json"))[0].p).toEqual([4, 5, 6]);
  expect(said).toMatch(/cam\.json: .*saved in Studio under \/hide\.hide at [\d.]+ s\/t/);
});

test("a retime that stops on a later lane leaves the earlier lanes as they were", () => {
  writeJson(lane("cam.json"), [{ id: "a", cue: "hide.hide", dt: 0, p: [0, 1, 2], l: [0, 0, 0] }]);
  writeJson(lane("lights.json"), { keys: [{ id: "lamp", cue: "hide.howse", t: 0 }] });
  const before = readFileSync(lane("cam.json"), "utf8");

  expect(() => beats(["estimate"], film)).toThrow(/howse/);
  expect(readFileSync(lane("cam.json"), "utf8")).toBe(before);
});

test("a dragged camera row with no id of its own is named by its cue", () => {
  writeJson(lane("cam.json"), [{ cue: "hide.hide", dt: 0, p: [0, 1, 2], l: [0, 0, 0] }]);
  beats(["estimate"], film);
  const cam = readJson(lane("cam.json"));
  cam[0].t += 0.25;
  writeJson(lane("cam.json"), cam);

  const said = beats(["retime"], film);

  expect(said).toContain("cam.json hide.hide +0.25 s");
});

test("a line with at and until is timed to the picture, and a clash with the line before is named", () => {
  const [run, hide] = BEATS.lines;
  writeJson(join(film, "src/beats.json"), { ...BEATS, lines: [run, { ...hide, at: 6, until: 8 }] });

  beats(["estimate"], film);

  const { times } = readJson(join(film, "src/beats.json"));
  expect([times.hide, times["hide.end"], times.end]).toEqual([6, 8, 8.5]);
  expect(times["hide.hide"]).toBeGreaterThan(6);
  expect(times["hide.hide"]).toBeLessThan(8);

  writeJson(join(film, "src/beats.json"), { ...BEATS, lines: [run, { ...hide, at: 0.5 }] });
  expect(() => beats(["estimate"], film)).toThrow('line hide: "at" 0.5 s is before line run ends');
});

test("a line whose at or until is not a number is named instead of gluing text onto the clock", () => {
  const [run, hide] = BEATS.lines;
  for (const bad of [{ at: "6" }, { until: "8" }]) {
    writeJson(join(film, "src/beats.json"), { ...BEATS, lines: [run, { ...hide, ...bad }] });
    const key = Object.keys(bad)[0];
    expect(() => beats(["estimate"], film)).toThrow(`line hide: "${key}" must be a number of seconds`);
  }
});
