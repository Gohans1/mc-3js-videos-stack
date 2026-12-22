import type { NarrationWord } from "./narration.ts";

export interface CaptionCue {
  s: number;
  e: number;
  text: string;
  words: NarrationWord[];
  speaker?: string;
}

export function cues(
  lines: readonly { words: readonly NarrationWord[]; until?: number }[],
  heard?: (second: number) => number,
  options?: {
    chars?: number;
    min?: number;
    max?: number;
    gap?: number;
    maxWords?: number;
    maxPause?: number;
  },
): CaptionCue[];

export function srt(list: readonly Pick<CaptionCue, "s" | "e" | "text">[]): string;
