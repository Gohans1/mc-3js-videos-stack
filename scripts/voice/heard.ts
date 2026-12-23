import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../../packages/live-studio/src/file-json.ts";
import {
  type NarrationAudio,
  narrationClipLength,
  narrationLines,
} from "../../packages/live-studio/src/narration.ts";
import { probeAudio } from "../../packages/live-studio/src/sound.mjs";
import { voiceFileOf } from "../../packages/live-studio/src/voice-map.mjs";

export type LaneWord = { s: number; e: number; muted: boolean } | null;
type Word = { w: string; s: number; e: number };
type Clip = NarrationAudio["sfx"][number];

const json = <T>(file: string) =>
  existsSync(file) ? (parseFileJson(readFileSync(file, "utf8")) as T) : undefined;

const soundOf = (film: string) => {
  const conf = json<{ "live-studio"?: { soundTimeline?: string } }>(join(film, "package.json"));
  const file = conf?.["live-studio"]?.soundTimeline ?? "src/timeline/audio.json";
  return { file, audio: json<NarrationAudio>(join(film, file)) };
};

const switchedOff = (film: string, narration: string) =>
  ["choices.json", "sound_choices.json"].some(
    (f) => json<Record<string, { set?: string }>>(join(film, f))?.[narration]?.set === "off",
  );

export const laneWords = (
  film: string,
  words: readonly Word[],
  audio: NarrationAudio | undefined = soundOf(film).audio,
): LaneWord[] => {
  const narration = audio?.narration;
  if (!narration) return words.map(({ s, e }) => ({ s, e, muted: false }));
  const voice = voiceFileOf(film);
  const seconds = existsSync(voice) ? (probeAudio(voice)?.seconds ?? 0) : 0;
  const off = switchedOff(film, narration);
  const mutedTracks = new Set((audio.tracks ?? []).filter((t) => t.mute).map((t) => t.id));
  const silent = (c: Clip) => off || Boolean(c.muted || mutedTracks.has(c.track ?? ""));
  const clips = (audio.sfx ?? [])
    .filter((c) => c.name === narration)
    .toSorted((a, b) => Number(silent(a)) - Number(silent(b)) || a.at - b.at);
  return words.map((word) => {
    const middle = (word.s + word.e) / 2;
    const clip = clips.find((c) => {
      const from = c.start ?? 0;
      return middle >= from && middle < from + narrationClipLength(c, seconds) * (c.rate ?? 1);
    });
    if (!clip) return null;
    const line = { text: word.w, s: word.s, e: word.e, words: [word] };
    const [on] = narrationLines([line], { ...audio, sfx: [clip] }, seconds)[0]!.words;
    return { s: on!.s, e: on!.e, muted: silent(clip) };
  });
};

const STRETCHES = 4;
const named = (take: readonly Word[], picked: readonly Word[]) => {
  const chosen = new Set(picked);
  const stretches: Word[][] = [];
  take.forEach((word, i) => {
    if (!chosen.has(word)) return;
    if (i && chosen.has(take[i - 1]!)) stretches.at(-1)!.push(word);
    else stretches.push([word]);
  });
  const shown = stretches
    .slice(0, STRETCHES)
    .map(
      (words) =>
        `"${words
          .slice(0, 5)
          .map((w) => w.w)
          .join(" ")}${words.length > 5 ? " …" : ""}" at ${words[0]!.s.toFixed(2)} s of the take`,
    );
  if (stretches.length > STRETCHES) shown.push(`${stretches.length - STRETCHES} more stretches`);
  return shown.join("; ");
};

export const unheardWarnings = (
  film: string,
  take: readonly Word[],
  {
    laid = true,
    end,
    audio,
    cutFix = "bun run voice:assemble --clips lays the whole take again (replaces every change made by hand to the narration clips)",
  }: {
    cutFix?: string;
    laid?: boolean;
    end?: { at: number; fix: (lastWordEnd: number) => string };
    audio?: NarrationAudio;
  },
) => {
  const lane = laid
    ? laneWords(film, take, audio)
    : take.map(({ s, e }) => ({ s, e, muted: false }) as LaneWord);
  const count = (words: readonly Word[]) => `WARN ${words.length} of ${take.length} words of the take`;
  const cut = take.filter((_, i) => !lane[i]);
  const muted = take.filter((_, i) => lane[i]?.muted);
  const late = end ? take.filter((_, i) => lane[i] && lane[i]!.e > end.at + 0.05) : [];
  const last = late.length ? Math.max(...lane.map((w) => w?.e ?? 0)) : 0;
  const lines = [
    ...(cut.length
      ? [
          `${count(cut)} are not heard (${named(take, cut)}): no narration clip in ${soundOf(film).file} plays them. Not cut on purpose? ${cutFix}`,
        ]
      : []),
    ...(muted.length
      ? [`${count(muted)} are muted (${named(take, muted)}): the narration is switched off or muted`]
      : []),
    ...(late.length
      ? [
          `${count(late)} play after the picture's end at ${end!.at.toFixed(2)} s (${named(take, late)}); the last word ends at ${last.toFixed(2)} s: ${end!.fix(last)}`,
        ]
      : []),
  ];
  return { lines, cut: cut.length };
};
