import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sizeFaults } from "../../packages/live-studio/src/readable.mjs";
import { beats } from "../beats";

const BEATS_CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../beats.ts");

let film: string;
const lane = (name: string) => join(film, "src/timeline", name);
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));

beforeEach(() => {
  film = mkdtempSync(join(tmpdir(), "beats-fixes-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeJson(join(film, "src/edit.json"), { end: 10 });
});

afterEach(() => rmSync(film, { recursive: true, force: true }));

test("preserves Vietnamese diacritics in norm/syllables, reads BOM JSON, and handles $ tokens safely", () => {
  writeFileSync(
    join(film, "src/beats.json"),
    `\uFEFF${JSON.stringify({
      source: "",
      pace: { syllable: 0.1 },
      lines: [
        {
          id: "vn",
          text: "Ở đường này giá $100.",
          cues: { o: "ở", gia: "giá", price: "$100" },
          pauses: { nay: 0.25 },
          pause: 0.2,
        },
      ],
      words: [],
      times: {},
    })}`,
    "utf8",
  );
  writeFileSync(lane("cam.json"), `\uFEFF${JSON.stringify([{ id: "c1", cue: "vn.o", dt: 0, p: [0, 0, 5], l: [0, 0, 0] }])}`);

  const out = beats(["estimate"], film);
  expect(out).not.toContain("NaN");

  const sheet = readJson(join(film, "src/beats.json"));
  expect(sheet.times["vn.o"]).toBeCloseTo(0.1, 3);
  expect(sheet.times["vn.gia"]).toBeGreaterThan(sheet.times["vn.o"]);
  expect(sheet.times.end).toBeGreaterThan(sheet.times["vn.end"]);
  expect(sheet.words.some((w: [string]) => w[0] === "$100.")).toBe(true);
  expect(readJson(lane("cam.json"))[0].t).toBeCloseTo(0.1, 3);

  writeFileSync(
    join(film, "heard.json"),
    `\uFEFF${JSON.stringify([
      { w: "Ở", s: 0.2, e: 0.4 },
      { w: "này", s: 0.7, e: 0.9 },
      { w: "giá", s: 0.95, e: 1.1 },
      { w: "100", s: 1.2, e: 1.5 },
    ])}`,
    "utf8",
  );
  beats(["voice", join(film, "heard.json")], film);
  const afterVoice = readJson(join(film, "src/beats.json"));
  expect(afterVoice.times["vn.o"]).toBeCloseTo(0.2, 3);
  expect(afterVoice.words[1][1]).toBeGreaterThanOrEqual(0.4);
  expect(afterVoice.words[1][2]).toBeLessThanOrEqual(0.7);
});

test("clamps interpolated ASR words when neighboring heard spans overlap", () => {
  writeJson(join(film, "src/beats.json"), {
    source: "",
    pace: { tail: 0.2 },
    lines: [{ id: "l1", text: "One two three missing five six.", cues: {} }],
    words: [],
    times: {},
  });
  writeJson(join(film, "heard.json"), [
    { w: "One", s: 0.1, e: 0.3 },
    { w: "two", s: 0.3, e: 0.5 },
    { w: "three", s: 1.0, e: 1.6 },
    { w: "five", s: 1.3, e: 1.8 },
    { w: "six", s: 1.9, e: 2.1 },
  ]);

  beats(["voice", join(film, "heard.json")], film);
  const words = readJson(join(film, "src/beats.json")).words as [string, number, number, number][];
  for (const [, s, e] of words) {
    expect(e).toBeGreaterThanOrEqual(s);
  }
});

test("retimes shots[].hits[].t, fx.json black keys, and gainKeys with --from-dt support", () => {
  writeJson(join(film, "src/beats.json"), {
    source: "",
    pace: { lead: 0.1, word: 0.05, syllable: 0.12, comma: 0.05, dash: 0.05, stop: 0.05, tail: 0.15 },
    lines: [
      { id: "a", text: "Watch the door.", cues: { door: "door" } },
      { id: "b", text: "Then jump.", cues: { jump: "jump" } },
    ],
    words: [],
    times: {},
  });
  writeJson(lane("shots.json"), [
    { id: "s1", t: 0, cue: "a.door", dt: 0.1, hits: [{ t: 0.3, shake: 1 }] },
  ]);
  writeJson(lane("fx.json"), {
    black: [{ id: "blk", cue: "b.jump", dt: -0.05 }],
  });
  writeJson(lane("audio.json"), {
    beds: [
      {
        name: "pad",
        cue: "a",
        dt: 0,
        cueTo: "end",
        dtTo: 0,
        gain: -10,
        gainKeys: [{ t: 0.2, gain: -4, cue: "a.door", dt: 0 }],
      },
    ],
    sfx: [],
  });

  beats(["estimate"], film);
  const t1 = readJson(join(film, "src/beats.json")).times;
  const s1AfterEst = readJson(lane("shots.json"))[0];
  expect(s1AfterEst.t).toBeCloseTo(t1["a.door"] + 0.1, 3);
  expect(s1AfterEst.hits[0].t).toBeCloseTo(0.3 + s1AfterEst.t, 3);
  expect(readJson(lane("fx.json")).black[0].t).toBeCloseTo(t1["b.jump"] - 0.05, 3);

  const audioDragged = readJson(lane("audio.json"));
  audioDragged.beds[0].gainKeys[0].t += 0.4;
  writeJson(lane("audio.json"), audioDragged);
  const retimeKept = beats(["retime"], film);
  expect(retimeKept).toContain("gainKeys");
  expect(readJson(lane("audio.json")).beds[0].gainKeys[0].dt).toBeCloseTo(0.4, 3);

  const fromDtOut = beats(["retime", "--from-dt"], film);
  expect(fromDtOut).not.toContain("kept");
  const audioReset = readJson(lane("audio.json"));
  audioReset.beds[0].gainKeys[0].dt = 0.1;
  audioReset.beds[0].gainKeys[0].t = 9.9;
  writeJson(lane("audio.json"), audioReset);
  beats(["retime", "--from-dt"], film);
  expect(readJson(lane("audio.json")).beds[0].gainKeys[0].dt).toBeCloseTo(0.1, 3);

  writeJson(join(film, "heard.json"), [
    { w: "Watch", s: 1.0, e: 1.2 },
    { w: "the", s: 1.2, e: 1.3 },
    { w: "door", s: 2.0, e: 2.3 },
    { w: "Then", s: 2.5, e: 2.7 },
    { w: "jump", s: 3.4, e: 3.7 },
  ]);
  beats(["voice", join(film, "heard.json")], film);
  const s1AfterVoice = readJson(lane("shots.json"))[0];
  expect(s1AfterVoice.hits[0].t).toBeCloseTo(s1AfterEst.hits[0].t + (s1AfterVoice.t - s1AfterEst.t), 3);
  expect(readJson(lane("fx.json")).black[0].t).toBeCloseTo(3.35, 3);
});

test("enforces 9:16 caption width, supports line.captions, preserves unstyled lane with item preset, and exits 0 on help", () => {
  writeJson(join(film, "src/beats.json"), {
    source: "",
    pace: PACE_FIXTURE,
    lines: [
      { id: "long", text: "Extraordinary international investigations continue.", cues: {} },
      { id: "custom", text: "Wait for it.", cues: {}, captions: ["Wait for", "it"] },
    ],
    words: [],
    times: {},
  });
  writeJson(lane("text.json"), {
    items: [{ id: "title", kind: "text", text: "MY TITLE", from: 0, to: 1 }],
  });

  beats(["estimate"], film);

  const textDoc = readJson(lane("text.json"));
  expect(textDoc.preset).toBeUndefined();
  const beatCaps = textDoc.items.filter((it: { gen?: string }) => it.gen === "beats");
  expect(beatCaps.length).toBeGreaterThanOrEqual(4);
  for (const cap of beatCaps) {
    expect(cap.preset).toBe("default");
    expect(sizeFaults(cap, "9:16")).toEqual([]);
  }
  expect(beatCaps.slice(-2).map((c: { text: string }) => c.text)).toEqual(["Wait for", "it"]);

  expect(beats(["help"], film)).toContain("Beat sheet:");
  const cliHelp = spawnSync("bun", [BEATS_CLI, "help"], { cwd: film, encoding: "utf8" });
  expect(cliHelp.status).toBe(0);
  expect(cliHelp.stdout).toContain("Beat sheet:");
});

test("retimes shots[].hits[].cue on shots without row.cue and counts shots.json when only a hit moves", () => {
  writeJson(join(film, "src/beats.json"), {
    source: "",
    pace: PACE_FIXTURE,
    lines: [{ id: "open", text: "Then slam the door.", cues: { slam: "slam" } }],
    words: [],
    times: {},
  });
  writeJson(lane("shots.json"), [
    { id: "s0", t: 0, hits: [{ t: 1.5, cue: "open.slam", dt: 0.05, shake: 1 }] },
  ]);

  const estOut = beats(["estimate"], film);
  const estTimes = readJson(join(film, "src/beats.json")).times;
  const estShot = readJson(lane("shots.json"))[0];
  expect(estOut).toContain('"shots.json":1');
  expect(estShot.t).toBe(0);
  expect(estShot.hits[0].t).toBeCloseTo(estTimes["open.slam"] + 0.05, 3);
  expect(estShot.hits[0].beat).toBeCloseTo(estTimes["open.slam"] + 0.05, 3);

  writeJson(join(film, "heard.json"), [
    { w: "Then", s: 0.2, e: 0.5 },
    { w: "slam", s: 2.0, e: 2.3 },
    { w: "the", s: 2.3, e: 2.5 },
    { w: "door", s: 2.5, e: 2.9 },
  ]);
  const voiceOut = beats(["voice", join(film, "heard.json")], film);
  const voiceShot = readJson(lane("shots.json"))[0];
  expect(voiceOut).toContain('"shots.json":1');
  expect(voiceShot.t).toBe(0);
  expect(voiceShot.hits[0].t).toBeCloseTo(2.05, 3);
});

const PACE_FIXTURE = {
  lead: 0.1,
  word: 0.05,
  syllable: 0.12,
  comma: 0.05,
  dash: 0.05,
  stop: 0.05,
  tail: 0.15,
};
