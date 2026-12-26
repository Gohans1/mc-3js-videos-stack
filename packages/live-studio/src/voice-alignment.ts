export interface WordTiming {
  w: string;
  s: number;
  e: number;
}

export interface CharacterAlignment {
  characters?: string[];
  character_start_times_seconds?: number[];
  character_end_times_seconds?: number[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The words of a voice provider's character timings, audio tags left out. `blood/cmd/voice` does the same for `voice:gen`. */
export const alignmentToWords = (
  alignment: CharacterAlignment,
): { text: string; dur: number; words: WordTiming[] } => {
  const {
    characters = [],
    character_start_times_seconds: starts = [],
    character_end_times_seconds: ends = [],
  } = alignment;
  const words: WordTiming[] = [];
  let cur = "",
    wStart = -1,
    wEnd = -1;
  const flush = () => {
    if (!cur) return;
    const s = Number.isFinite(wStart) && wStart >= 0 ? wStart : 0;
    const rawE = Number.isFinite(wEnd) && wEnd >= 0 ? wEnd : s;
    words.push({ w: cur, s: r3(s), e: r3(Math.max(s, rawE)) });
    cur = "";
    wStart = -1;
    wEnd = -1;
  };
  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i] ?? "";
    if (ch === "[") {
      const limit = Math.min(characters.length - 1, i + 401);
      let closeIdx = -1;
      for (let j = i + 1; j <= limit; j++) {
        const inner = characters[j] ?? "";
        if (inner === "\r" || inner === "\n") break;
        if (inner === "]") {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        flush();
        i = closeIdx;
        continue;
      }
    }
    if (!ch || /\s/.test(ch)) {
      flush();
      continue;
    }
    if (!cur) {
      const rawStart = starts[i];
      wStart =
        typeof rawStart === "number" && Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : 0;
    }
    cur += ch;
    const rawEnd = ends[i];
    wEnd = typeof rawEnd === "number" && Number.isFinite(rawEnd) && rawEnd >= 0 ? rawEnd : wStart;
  }
  flush();
  const dur = r3(Math.max(...ends.filter(Number.isFinite), words.at(-1)?.e ?? 0, 0));
  return { text: words.map((w) => w.w).join(" "), dur, words };
};
