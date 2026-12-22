import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { projectClock } from "../packages/live-studio/src/project-clock.mjs";
import { compileTiming, type Timing } from "../packages/live-studio/src/timing.mjs";
import { voiceMapOf } from "../packages/live-studio/src/film.mjs";
import { writeAtomicSync } from "../packages/live-studio/src/voice-map.mjs";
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

export const pictureFollows = (film: string): "cues" | "built" | "voice" => {
  if (existsSync(join(film, "src/beats.json"))) return "cues";
  if (existsSync(join(film, BUILT_WORDS))) return "built";
  const edit = optional(join(film, "src/edit.json")) as { voice?: { lines?: unknown[] } } | undefined;
  const timed =
    Boolean(timingOf(film).speeds?.length) ||
    ["draft_video.mp4", "final.mp4"].some((f) => existsSync(join(film, "renders", f)));
  return edit?.voice?.lines?.length && timed ? "built" : "voice";
};

export const voiceMapWords = (film: string): TimedWord[] =>
  (optional(voiceMapOf(film)) as { lines?: { words?: TimedWord[] }[] } | undefined)?.lines?.flatMap(
    (line) => line.words ?? [],
  ) ?? [];

export const sameTake = (a: readonly TimedWord[], b: readonly TimedWord[]) =>
  a.length === b.length && a.every((w, i) => Math.abs(w.s - b[i]!.s) < 0.05);

export const sceneWords = (film: string): { scene: TimedWord[]; heard: TimedWord[] } => {
  const cues = buildVoiceCues(film);
  if (cues.stale)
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
