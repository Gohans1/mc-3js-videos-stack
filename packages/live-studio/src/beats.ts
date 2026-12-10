export interface BeatSheet {
  times: Record<string, number>;
  words: unknown[];
}

export type BeatWord = [word: string, start: number, end: number, line: number];

export function cuesOf(sheet: BeatSheet) {
  const cue = (name: string, dt = 0) => {
    const at = sheet.times[name];
    if (at === undefined)
      throw new Error(
        `src/beats.json has no cue "${name}" (bun run beats show lists them; bun run beats estimate after adding one)`,
      );
    return at + dt;
  };
  return { cue, END: sheet.times.end ?? 0, WORDS: sheet.words as BeatWord[] };
}
