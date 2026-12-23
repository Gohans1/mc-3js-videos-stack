import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { projectClock } from "../packages/live-studio/src/project-clock.mjs";
import { probeAudio } from "../packages/live-studio/src/sound.mjs";
import { compileTiming, type Timing } from "../packages/live-studio/src/timing.mjs";
import {
  assertInsideDir,
  buildVoiceMap,
  takeAudios,
  type VoicePlacement,
  voiceFileOf,
  voiceMapOf,
  writeAtomicSync,
} from "../packages/live-studio/src/voice-map.mjs";
import { buildVoiceCues } from "./voice/cues.ts";

export const BUILT_WORDS = "src/built.words.json";

export type TimedWord = { w: string; s: number; e: number };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const json = (file: string) => parseFileJson(readFileSync(file, "utf8"));
const optional = (file: string) => (existsSync(file) ? json(file) : undefined);
const confOf = (film: string) =>
  (optional(join(film, "package.json")) as { "live-studio"?: Record<string, string> } | undefined)?.[
    "live-studio"
  ] ?? {};
const timingOf = (film: string) => {
  const file = confOf(film).timingTimeline;
  return ((file && optional(join(film, file))) || {}) as Timing;
};

type VoiceMap = ReturnType<typeof buildVoiceMap> & { placements?: unknown[] };

const laidLines = (film: string) =>
  (optional(join(film, "src/edit.json")) as { voice?: { lines?: [number, number][] } } | undefined)?.voice
    ?.lines;
const timed = (film: string) =>
  Boolean(timingOf(film).speeds?.length) ||
  ["draft_video.mp4", "final.mp4"].some((f) => existsSync(join(film, "renders", f)));

export const pictureFollows = (film: string): "cues" | "built" | "voice" => {
  if (existsSync(join(film, "src/beats.json"))) return "cues";
  if (existsSync(join(film, BUILT_WORDS))) return "built";
  return laidLines(film)?.length && timed(film) ? "built" : "voice";
};

const mapAt = (file: string) => {
  try {
    return optional(file) as VoiceMap | undefined;
  } catch {
    return undefined;
  }
};
const wordsOf = (map: VoiceMap | undefined): TimedWord[] =>
  map?.lines?.flatMap((line) => line.words ?? []) ?? [];

export const voiceMapWords = (film: string) => wordsOf(mapAt(voiceMapOf(film)));

export const sameTake = (a: readonly TimedWord[], b: readonly TimedWord[]) =>
  a.length === b.length && a.every((w, i) => Math.abs(w.s - b[i]!.s) < 0.05);

export const sceneWords = (
  film: string,
  mapLines?: VoiceMap["lines"],
): { scene: TimedWord[]; heard: TimedWord[] } => {
  const cues = buildVoiceCues(film, undefined, { lines: mapLines, evenMuted: true });
  if (!mapLines && cues.stale)
    throw new Error(
      `the takes in voice/takes changed after the film's voice was assembled and ${voiceMapOf(film)} is gone`,
    );
  const heard = cues.lines.flatMap((line) => line.words);
  if (!heard.length) throw new Error(cues.audioFault ?? "the film has no narration words on it");
  const source = projectClock(film, confOf(film), "picture", undefined).basis.sourceDuration;
  const picture = compileTiming(timingOf(film), source);
  const scene = heard.map(({ w, s, e }) => ({
    w,
    s: r3(picture.sourceAt(s)),
    e: r3(picture.sourceAt(e, "before")),
  }));
  return { scene, heard };
};

export const keepBuiltWords = (film: string, words: readonly TimedWord[]) =>
  writeAtomicSync(
    join(film, BUILT_WORDS),
    `{ "words": [\n${words.map(({ w, s, e }) => JSON.stringify({ w, s, e })).join(",\n")}\n] }\n`,
  );

const SPAN_DRIFT = 0.25;

const describesTheSound = (
  film: string,
  out: string,
  previous: VoiceMap | undefined,
  planned: VoiceMap,
) => {
  const sound = voiceFileOf(film);
  if (!existsSync(sound)) return true;
  const made = statSync(sound).mtimeMs + 50;
  if (wordsOf(previous).length && statSync(out).mtimeMs + 50 >= statSync(sound).mtimeMs)
    return false;
  const said = planned.lines.map((line) => [line.s, line.e]);
  if ((said.at(-1)?.[1] ?? 0) > (probeAudio(sound)?.seconds ?? Infinity) + 0.05) return false;
  const laid = laidLines(film);
  if (!laid?.length || JSON.stringify(said) === JSON.stringify(laid)) return true;
  const takes = takeAudios(film);
  if (!takes.length || takes.some((take) => statSync(take.audio).mtimeMs > made)) return false;
  const near = (a?: number, b?: number) => Math.abs((a ?? Infinity) - (b ?? Infinity)) <= SPAN_DRIFT;
  return near(said[0]?.[0], laid[0]![0]) && near(said.at(-1)?.[1], laid.at(-1)![1]);
};

export const writeVoiceMap = (
  film: string,
  outFile: string,
  placements?: readonly VoicePlacement[],
) => {
  const out = assertInsideDir(film, outFile, "Voice map output");
  const previous = mapAt(out);
  const map: VoiceMap = buildVoiceMap(film, placements);
  if (!placements && !describesTheSound(film, out, previous, map))
    return { ...(previous ?? map), words: wordsOf(previous).length, unkept: undefined };
  if (placements)
    map.placements = placements.map(({ id, start, spokenEnd, naturalEnd }) => ({
      id,
      start,
      spokenEnd,
      naturalEnd,
    }));
  else if (Array.isArray(previous?.placements)) map.placements = previous.placements;

  const before = wordsOf(previous);
  let unkept: string | undefined;
  if (
    before.length &&
    !sameTake(before, wordsOf(map)) &&
    !existsSync(join(film, BUILT_WORDS)) &&
    pictureFollows(film) !== "cues" &&
    timed(film)
  )
    try {
      keepBuiltWords(film, sceneWords(film, previous!.lines).scene);
    } catch (error) {
      unkept = (error as Error).message;
      writeAtomicSync(
        join(film, BUILT_WORDS),
        `${JSON.stringify({ words: [], lost: unkept, voice: before })}\n`,
      );
    }
  writeAtomicSync(out, JSON.stringify(map));
  return { ...map, words: wordsOf(map).length, unkept };
};
