import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  DEFAULT_TEXT_PRESET,
  stripSubtitlePunctuation,
  textPresetOf,
} from "../packages/film-stage/src/titles-catalog.ts";
import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { commitToolEdits, openToolEdit } from "../packages/live-studio/src/tool-write.ts";
import { writeAtomicSync } from "../packages/live-studio/src/voice-map.mjs";
import { fitTiming, parsePins } from "./beats-fit.ts";
import {
  BUILT_WORDS,
  keepBuiltWords,
  pictureFollows,
  sameTake,
  sceneWords,
  voiceMapWords,
  type TimedWord,
} from "./built-words.ts";
import { laneWords } from "./voice/heard.ts";

const HELP = `Beat sheet: every script line and keyword ("cue") gets one time in src/beats.json, and every timeline row that
names a cue follows it, so the picture is locked to the words before a voice exists and re-snaps when the voice lands.
  bun run beats init <script.txt>  start src/beats.json (one line of the file = one beat line, ids l1, l2, ...: rename
                                   them and add "cues": { "<name>": "<word of that line>" }, "<word>#2" for its second
                                   use) and src/beats.ts (scene code reads times with cue("<line>.<cue>", dt) and END)
  bun run beats estimate           times from syllables at the "pace" in src/beats.json (no voice yet); the default
                                   pace assumes a take cut by voice:tighten (0.05 s pauses); optional line.pauses
                                   ({"word": seconds}) and line.pause add extra silence. A silent film timed to its picture:
                                   line.at starts a line on that second, line.until ends it there
  bun run beats voice <words.json> times from the heard words: an array of {w|word|text, s|start, e|end} in heard
                                   seconds, or an object holding it under "words" (bun run voice:align writes
                                   voice/takes/<take>.words.json; bun run voice:cues --json gives the assembled film's)
  bun run beats fit <new.words.json> [--pin <scene>=<heard>]...
                                   the picture is already built and a new take reads at other times: writes speeds into
                                   timingTimeline so each phrase (and each pinned scene second) lands where the new take
                                   says it. What the picture was built to is taken from the voice on the film the first time
                                   and kept in src/built.words.json (scene seconds; delete it only after re-timing the scene
                                   code to another take), so before or after voice:assemble both work, any number of times.
                                   new = the take's words.json, or renders/live/voice_map.json once it is assembled.
                                   Lanes after it: the voice gets its own clock (unstretched); sfx, captions, overlays and
                                   grades follow the picture; beds are not stretched, their from/to move with the picture.
                                   Picture cuts stay. Use it instead of beats voice on a film with no src/beats.json
                                   It ends with a WARN naming the take's words the film will not play (cut from the
                                   narration clips, muted, or after the picture's end, with the "end" that keeps them);
                                   a cut word is not an anchor. Where no speed can bring a phrase to its word, a WARN names
                                   it, how early or late the picture is, and the hold or clip move that fixes it
  bun run beats retime [--from-dt] re-apply the current times (after adding rows that name a cue or changing a dt;
                                   --from-dt ignores Studio drags where t != beat and trusts the row's dt)
                                   fit and retime save the timeline files through Studio's own write path, so a value
                                   saved in Studio does not come back over theirs; the output names each file where they
                                   replaced one, and each where Studio's saved value or row stood over what the file said.
                                   They write their files last, so a run that stops on an error has changed no timeline
  bun run beats show               every time, in order
  bun run beats script             the narration as one paragraph, to paste into a voice generator
  bun run beats help               print this guide
A row follows a cue with "cue" (+ "dt" seconds after it): cam.json, shots.json (and hits[].t), lights.json keys (t),
fx.json black keys (t), audio.json sfx (at), beds (from by cue/dt, to by cueTo/dtTo), adjust.json grades (from and to,
the same way), text.json items (from; the item keeps its length); a grade or bed with no cue keeps its seconds through every
retime. Leave the row's own time out: the cue and dt always place it. Each placed row carries "beat" (the time beats wrote);
a row whose time no longer equals its "beat" was dragged in the Studio, so its dt takes the drag and the row keeps that
distance from its cue. Change a row's timing by editing dt, never by editing the time next to a "beat". Line times are
"<id>" (first word), "<id>.end" (last word's end) and "end" (the film's end: last word + pace.tail, written to src/edit.json).
Captions (text items with "gen": "beats", up to 3 words / 24 chars per 9:16 line or explicit line.captions, punctuation
stripped) are rebuilt from the words on every run; other items stay; a text lane with no "preset" of its own gets
"default" and defaults.y 0.762 (or items carry "preset": "default" when a hand-written item uses the unstyled lane).
A row whose cue + dt falls before 0 is placed at 0. After estimate or voice, pairs of neighbouring cues left with under
0.5 s and less than 70% of the time they had are listed: the action between them may now be too fast.`;

type Line = {
  id: string;
  text: string;
  cues: Record<string, string>;
  pauses?: Record<string, number>;
  pause?: number;
  at?: number;
  until?: number;
  captions?: string[];
};
type Word = [string, number, number, number];
type Sheet = {
  source: string;
  pace: Record<string, number>;
  lines: Line[];
  words: Word[];
  times: Record<string, number>;
};
type Row = Record<string, unknown>;
type Times = Record<string, number>;

class BeatsError extends Error {}

const PACE = {
  lead: 0.1,
  word: 0.057,
  syllable: 0.128,
  comma: 0.05,
  dash: 0.05,
  stop: 0.05,
  tail: 0.15,
};
const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
const READER = `import { cuesOf } from "live-studio/beats";

import beats from "./beats.json";

export const { cue, END, WORDS } = cuesOf(beats);
`;

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const tokens = (text: string) => text.replace(/—/g, "— ").split(/\s+/).filter(Boolean);
const norm = (w: string) => {
  const k = w
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  const n = NUMBER_WORDS.indexOf(k);
  return n >= 0 ? String(n) : k;
};
const syllables = (w: string) => {
  const k = w
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (/^\d+$/.test(k)) return k.length;
  return Math.max(1, k.replace(/e$/, "").match(/[aeiouy]+/g)?.length ?? 1);
};
const pauseAfter = (w: string, pace: Record<string, number>) =>
  /[.?!]$/.test(w) ? pace.stop! : w.endsWith("—") ? pace.dash! : /[,;:]$/.test(w) ? pace.comma! : 0;
const paceOf = (sheet: Sheet): Record<string, number> => ({ ...PACE, ...sheet.pace });

function estimate(sheet: Sheet): Word[] {
  const pace = paceOf(sheet);
  const out: Word[] = [];
  let t = pace.lead!;
  sheet.lines.forEach((line, li) => {
    for (const key of ["at", "until"] as const)
      if (line[key] !== undefined && !Number.isFinite(line[key]))
        throw new BeatsError(`line ${line.id}: "${key}" must be a number of seconds, got ${JSON.stringify(line[key])}`);
    if (line.at !== undefined) {
      const spoken = out.at(-1)?.[2] ?? 0;
      if (line.at < spoken)
        throw new BeatsError(
          `line ${line.id}: "at" ${line.at} s is before line ${sheet.lines[li - 1]?.id} ends (${spoken} s)`,
        );
      t = line.at;
    }
    const start = t;
    const first = out.length;
    const seen = new Map<string, number>();
    for (const w of tokens(line.text)) {
      const k = norm(w);
      const occ = (seen.get(k) ?? 0) + 1;
      seen.set(k, occ);
      const d = pace.word! + pace.syllable! * syllables(w);
      out.push([w, r3(t), r3(t + d), li]);
      const extraPause =
        line.pauses?.[`${k}#${occ}`] ??
        (occ === 1 ? line.pauses?.[k] : undefined) ??
        line.pauses?.[k] ??
        line.pauses?.[w] ??
        0;
      t += d + pauseAfter(w, pace) + (Number.isFinite(extraPause) ? Math.max(0, extraPause) : 0);
    }
    if (line.until !== undefined && out.length > first) {
      if (!(line.until > start))
        throw new BeatsError(`line ${line.id}: "until" ${line.until} s is not after its start ${r3(start)} s`);
      const fit = (line.until - start) / (out.at(-1)![2] - start);
      for (const word of out.slice(first)) {
        word[1] = r3(start + (word[1] - start) * fit);
        word[2] = r3(start + (word[2] - start) * fit);
      }
      t = line.until;
    }
    const linePause =
      typeof line.pause === "number" && Number.isFinite(line.pause)
        ? Math.max(0, line.pause)
        : (pace.line ?? 0);
    t += linePause;
  });
  return out;
}

function readWords(file: string): { w: string; s: number; e: number }[] {
  if (!existsSync(file)) throw new BeatsError(`no words file ${file}`);
  const raw = parseFileJson(readFileSync(file, "utf8")) as
    | Row[]
    | { words?: Row[]; lines?: Array<{ words?: Row[] } | null> }
    | null;
  const list: Row[] = Array.isArray(raw)
    ? raw
    : (raw?.words ??
      (Array.isArray(raw?.lines)
        ? raw.lines.flatMap((l) => (Array.isArray(l?.words) ? l.words : []))
        : []));
  const words = list.map((x) => {
    const s = Number(x.s ?? x.start);
    const e = Number(x.e ?? x.end);
    return {
      w: `${(x.w ?? x.word ?? x.text ?? "") as string}`,
      s,
      e: Number.isFinite(s) && Number.isFinite(e) ? Math.max(s, e) : e,
    };
  });
  if (!words.length || words.some((h) => !Number.isFinite(h.s) || !Number.isFinite(h.e)))
    throw new BeatsError(
      `${file}: expected words with numeric start and end ({w, s, e} or {word, start, end})`,
    );
  return words;
}

function align(sheet: Sheet, words: readonly { w: string }[], file: string) {
  const heard = words.map((x) => ({ k: norm(x.w) }));
  const script = sheet.lines.flatMap((line, li) =>
    tokens(line.text).map((w) => ({ w, li, k: norm(w) })),
  );
  const n = script.length;
  const m = heard.length;
  const differs = (i: number, j: number) => (script[i - 1]!.k === heard[j - 1]!.k ? 0 : 1);
  const cost = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => i + j),
  );
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      cost[i]![j] = Math.min(
        cost[i - 1]![j]! + 1,
        cost[i]![j - 1]! + 1,
        cost[i - 1]![j - 1]! + differs(i, j),
      );
  const at: (number | null)[] = Array(n).fill(null);
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (!differs(i, j) && cost[i]![j] === cost[i]![j - 1]! + 1) j--;
    else if (cost[i]![j] === cost[i - 1]![j - 1]! + differs(i, j)) {
      if (!differs(i, j)) at[i - 1] = j - 1;
      i--;
      j--;
    } else if (cost[i]![j] === cost[i - 1]![j]! + 1) i--;
    else j--;
  }
  const missing = at.filter((x) => x === null).length;
  if (missing > n * 0.2)
    throw new BeatsError(
      `only ${n - missing} of ${n} script words were heard in ${file}: is it this film's script?`,
    );
  return { script, at };
}

function timed(
  script: ReturnType<typeof align>["script"],
  at: ({ s: number; e: number } | null)[],
): Word[] {
  const n = script.length;
  for (let i = 0; i < n; i++) {
    if (at[i]) continue;
    const prev = at.slice(0, i).findLast(Boolean);
    const nextIdx = at.findIndex((x, k) => k > i && x);
    const next = nextIdx >= 0 ? at[nextIdx]! : null;
    const s = prev ? prev.e : 0;
    const e = next ? Math.max(s, next.s) : s + 0.3;
    const gap = nextIdx >= 0 ? nextIdx - i + 1 : 2;
    const ws = s + (e - s) / gap;
    const we = Math.max(ws, s + (2 * (e - s)) / gap);
    at[i] = { s: ws, e: we };
  }
  return script.map((x, i) => [x.w, r3(at[i]!.s), r3(at[i]!.e), x.li]);
}

function fromVoice(sheet: Sheet, file: string): Word[] {
  const heard = readWords(file);
  const { script, at } = align(sheet, heard, file);
  return timed(
    script,
    at.map((j) => (j === null ? null : heard[j]!)),
  );
}

function timesOf(sheet: Sheet, words: Word[]): Times {
  const pace = paceOf(sheet);
  const times: Times = {};
  sheet.lines.forEach((line, li) => {
    const own = words.filter((w) => w[3] === li);
    if (!own.length) throw new BeatsError(`line ${line.id} has no words`);
    times[line.id] = own[0]![1];
    times[`${line.id}.end`] = own.at(-1)![2];
    for (const [cue, word] of Object.entries(line.cues ?? {})) {
      const [token = "", nth = "1"] = word.split("#");
      const hit = own.filter((w) => norm(w[0]) === norm(token))[Number(nth) - 1];
      if (!hit) throw new BeatsError(`cue ${line.id}.${cue}: "${word}" is not in "${line.text}"`);
      times[`${line.id}.${cue}`] = hit[1];
    }
  });
  times.end = r3(words.at(-1)![2] + pace.tail!);
  return times;
}

type RetimeLog = { dragged: string[]; early: string[]; inverted: string[]; wideCaptions: string[] };

function follow(
  row: Row,
  field: string,
  cueKey: string,
  dtKey: string,
  beatKey: string,
  times: Times,
  where: string,
  log: RetimeLog,
  fromDt = false,
) {
  const cue = row[cueKey];
  if (typeof cue !== "string") return false;
  if (!(cue in times))
    throw new BeatsError(
      `${where}: a row names cue "${cue}", which src/beats.json does not have (bun run beats show lists them)`,
    );
  let dt = typeof row[dtKey] === "number" ? (row[dtKey] as number) : 0;
  const wrote = row[beatKey];
  const now = row[field];
  if (!fromDt && typeof wrote === "number" && typeof now === "number" && Math.abs(now - wrote) > 1e-4) {
    dt = r3(dt + now - wrote);
    log.dragged.push(
      `${where} ${(row.name ?? cue) as string} ${now - wrote > 0 ? "+" : ""}${r3(now - wrote)} s`,
    );
  }
  row[dtKey] = dt;
  const placed = r3(times[cue]! + dt);
  if (placed < 0)
    log.early.push(`${where} ${(row.name ?? cue) as string} (${cue} ${dt} s)`);
  row[field] = row[beatKey] = Math.max(0, placed);
  return true;
}

const SQUEEZE_UNDER = 0.5;
const SQUEEZE_SHARE = 0.7;
const CAPTION_PRESET = DEFAULT_TEXT_PRESET;
const CAPTION_Y = 0.762;
const DEFAULT_CAPTION_PX =
  typeof textPresetOf(DEFAULT_TEXT_PRESET)?.style?.size === "number"
    ? (textPresetOf(DEFAULT_TEXT_PRESET)!.style.size as number)
    : 75;
const CAPTION_MAX_CHARS = Math.max(1, Math.floor((1080 * 0.9) / (DEFAULT_CAPTION_PX * 0.54)));

const buildChunkHighlight = (chunk: readonly Word[]): [number, number][] => {
  const highlight: [number, number][] = [];
  let wordIdx = 0;
  for (const w of chunk) {
    const cleaned = stripSubtitlePunctuation(w[0]);
    const parts = cleaned.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) continue;
    if (parts.length === 1) {
      highlight.push([w[1], wordIdx]);
    } else {
      const span = Math.max(0, w[2] - w[1]);
      for (let k = 0; k < parts.length; k++) {
        highlight.push([r3(w[1] + (span * k) / parts.length), wordIdx + k]);
      }
    }
    wordIdx += parts.length;
  }
  return highlight;
};

function captions(
  words: Word[],
  lines: Line[] = [],
  itemPreset?: string,
  wideCaptions?: string[],
): Row[] {
  const items: Row[] = [];
  const pushItem = (text: string, chunkWords: readonly Word[], nextStart?: number) => {
    const end = chunkWords.at(-1)![2];
    const to = nextStart !== undefined && nextStart - end < 0.45 ? nextStart : end + 0.2;
    const highlight = buildChunkHighlight(chunkWords);
    items.push({
      id: `cap-${items.length + 1}`,
      kind: "text",
      ...(itemPreset ? { preset: itemPreset } : {}),
      text,
      from: chunkWords[0]![1],
      to: r3(to),
      ...(highlight.length ? { highlight } : {}),
      gen: "beats",
    });
  };
  const autoChunkLine = (own: Word[], afterLineStart?: number) => {
    let chunk: Word[] = [];
    const flush = (nextStart?: number) => {
      if (!chunk.length) return;
      const text = stripSubtitlePunctuation(chunk.map((w) => w[0]).join(" "));
      if (text) pushItem(text, chunk, nextStart);
      chunk = [];
    };
    own.forEach((w, i) => {
      if (chunk.length > 0) {
        const candidate = stripSubtitlePunctuation([...chunk, w].map((x) => x[0]).join(" "));
        if (candidate.length > CAPTION_MAX_CHARS) flush(w[1]);
      }
      chunk.push(w);
      const next = own[i + 1];
      if (
        /[.,?!;:—]$/.test(w[0]) ||
        chunk.length >= 3 ||
        !next ||
        next[1] - w[2] > 0.35
      ) {
        flush(next?.[1] ?? afterLineStart);
      }
    });
  };

  if (!lines.length) {
    const lineIds = [...new Set(words.map((w) => w[3]))].sort((a, b) => a - b);
    lineIds.forEach((li, idx) => {
      const own = words.filter((w) => w[3] === li);
      const nextLine = idx + 1 < lineIds.length ? words.find((w) => w[3] === lineIds[idx + 1]) : undefined;
      autoChunkLine(own, nextLine?.[1]);
    });
    return items;
  }

  lines.forEach((line, li) => {
    const own = words.filter((w) => w[3] === li);
    const nextLineWord = words.find((w) => w[3] > li);
    if (Array.isArray(line.captions)) {
      let at = 0;
      for (const phrase of line.captions) {
        const shown = tokens(phrase);
        if (!shown.length) continue;
        const said = own.slice(at, (at += shown.length));
        if (shown.map(norm).join(" ") !== said.map((w) => norm(w[0])).join(" ")) {
          throw new BeatsError(
            `caption "${phrase}" of line ${line.id} does not follow its text: "${said.map((w) => w[0]).join(" ")}"`,
          );
        }
        const text = stripSubtitlePunctuation(phrase);
        if (text) {
          if (text.length > CAPTION_MAX_CHARS) {
            wideCaptions?.push(`${line.id} "${text}" (${text.length} chars > ${CAPTION_MAX_CHARS})`);
          }
          pushItem(text, said, (own[at] ?? nextLineWord)?.[1]);
        }
      }
      if (at !== own.length) {
        throw new BeatsError(`the captions of line ${line.id} stop before "${own[at]![0]}"`);
      }
      return;
    }
    autoChunkLine(own, nextLineWord?.[1]);
  });
  return items;
}

function squeezed(before: Times, after: Times): string[] {
  const cues = Object.keys(after)
    .filter((cue) => cue !== "end" && !cue.endsWith(".end") && cue in before)
    .toSorted((a, b) => after[a]! - after[b]!);
  return cues.slice(1).flatMap((cue, i) => {
    const from = cues[i]!;
    const was = before[cue]! - before[from]!;
    const now = after[cue]! - after[from]!;
    return now < SQUEEZE_UNDER && now < was * SQUEEZE_SHARE
      ? [`${from} → ${cue} ${was.toFixed(2)} → ${now.toFixed(2)} s`]
      : [];
  });
}

function retime(film: string, times: Times, words: Word[], lines: Line[], fromDt = false) {
  const lanes: ReturnType<typeof openToolEdit>[] = [];
  const editLane = (name: string, change: (data: any) => unknown) => {
    const rel = `src/timeline/${name}`;
    if (!existsSync(join(film, rel))) return;
    const lane = openToolEdit(film, rel);
    lane.stage(change);
    lanes.push(lane);
  };
  const moved: Record<string, number> = {};
  const log: RetimeLog = { dragged: [], early: [], inverted: [], wideCaptions: [] };
  const count = (name: string) => (moved[name] = (moved[name] ?? 0) + 1);
  const byTime = (a: Row, b: Row) => (Number(a.t) || 0) - (Number(b.t) || 0);
  const rowLabel = (r: Row) => {
    const raw = r.name ?? r.cue ?? r.id;
    return typeof raw === "string" || typeof raw === "number" ? String(raw) : "?";
  };
  const noteInversions = (rows: Row[], where: string) => {
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1]!;
      const cur = rows[i]!;
      if (typeof prev.t === "number" && typeof cur.t === "number" && cur.t < prev.t - 1e-6) {
        log.inverted.push(
          `${where} ${rowLabel(cur)} (${r3(cur.t)} s) moved before ${rowLabel(prev)} (${r3(prev.t)} s)`,
        );
      }
    }
  };
  const retimeGainKeys = (row: Row, anchorField: "from" | "at", where: string) => {
    if (!Array.isArray(row.gainKeys)) return false;
    const anchorStart = typeof row[anchorField] === "number" ? (row[anchorField] as number) : 0;
    let changed = false;
    for (const k of row.gainKeys as Row[]) {
      if (!k || typeof k !== "object" || typeof k.cue !== "string") continue;
      if (!(k.cue in times))
        throw new BeatsError(
          `${where} gainKeys: a key names cue "${k.cue}", which src/beats.json does not have (bun run beats show lists them)`,
        );
      let dt = typeof k.dt === "number" ? k.dt : 0;
      const wrote = k.beat;
      const now = k.t;
      if (
        !fromDt &&
        typeof wrote === "number" &&
        typeof now === "number" &&
        Math.abs(now - wrote) > 1e-4
      ) {
        dt = r3(dt + now - wrote);
        log.dragged.push(
          `${where} gainKeys ${(row.name ?? k.cue) as string} ${now - wrote > 0 ? "+" : ""}${r3(now - wrote)} s`,
        );
      }
      k.dt = dt;
      k.t = k.beat = r3(Math.max(0, times[k.cue]! + dt - anchorStart));
      changed = true;
    }
    if (changed) (row.gainKeys as Row[]).sort(byTime);
    return changed;
  };

  for (const name of ["cam.json", "shots.json"]) {
    editLane(name, (rows: Row[]) => {
      for (const row of rows) {
        const was = typeof row.t === "number" ? row.t : undefined;
        const rowMoved = follow(row, "t", "cue", "dt", "beat", times, name, log, fromDt);
        let hitMoved = false;
        if (name === "shots.json" && Array.isArray(row.hits)) {
          const delta = rowMoved && was !== undefined ? (row.t as number) - was : 0;
          for (const hit of row.hits as Row[]) {
            if (!hit || typeof hit !== "object") continue;
            if (typeof hit.cue === "string") {
              if (follow(hit, "t", "cue", "dt", "beat", times, "shots.json hits", log, fromDt)) {
                hitMoved = true;
              }
            } else if (
              rowMoved &&
              was !== undefined &&
              Math.abs(delta) > 1e-6 &&
              typeof hit.t === "number"
            ) {
              hit.t = r3(Math.max(0, hit.t + delta));
            }
          }
        }
        if (rowMoved || hitMoved) count(name);
      }
      noteInversions(rows, name);
      return rows.sort(byTime);
    });
  }
  editLane("lights.json", (lights) => {
    const keys: Row[] = Array.isArray(lights) ? lights : (lights.keys ?? []);
    for (const row of keys)
      if (follow(row, "t", "cue", "dt", "beat", times, "lights.json", log, fromDt))
        count("lights.json");
    noteInversions(keys, "lights.json");
    keys.sort(byTime);
    return lights;
  });
  editLane("fx.json", (fx) => {
    if (!Array.isArray(fx.black)) return null;
    const black = fx.black as Row[];
    for (const row of black)
      if (follow(row, "t", "cue", "dt", "beat", times, "fx.json", log, fromDt)) count("fx.json");
    noteInversions(black, "fx.json");
    black.sort(byTime);
    return fx;
  });
  editLane("audio.json", (audio) => {
    for (const row of audio.sfx ?? []) {
      const movedSfx = follow(row, "at", "cue", "dt", "beat", times, "audio.json sfx", log, fromDt);
      const movedKeys = retimeGainKeys(row, "at", "audio.json sfx");
      if (movedSfx || movedKeys) count("audio.json");
    }
    for (const row of audio.beds ?? []) {
      const from = follow(row, "from", "cue", "dt", "beat", times, "audio.json bed", log, fromDt);
      const to = follow(
        row,
        "to",
        "cueTo",
        "dtTo",
        "beatTo",
        times,
        "audio.json bed",
        log,
        fromDt,
      );
      const movedKeys = retimeGainKeys(row, "from", "audio.json bed");
      if (typeof row.from === "number" && typeof row.to === "number" && row.from >= row.to)
        log.inverted.push(`audio.json bed ${rowLabel(row)} (${row.from} >= ${row.to} s)`);
      if (from || to || movedKeys) count("audio.json");
    }
    return audio;
  });
  editLane("adjust.json", (adjust) => {
    for (const row of adjust.items ?? []) {
      const from = follow(row, "from", "cue", "dt", "beat", times, "adjust.json", log, fromDt);
      const to = follow(row, "to", "cueTo", "dtTo", "beatTo", times, "adjust.json", log, fromDt);
      if (typeof row.from === "number" && typeof row.to === "number" && row.from >= row.to)
        log.inverted.push(`adjust.json ${rowLabel(row)} (${row.from} >= ${row.to} s)`);
      if (from || to) count("adjust.json");
    }
    return adjust;
  });
  editLane("text.json", (text) => {
    const kept: Row[] = (text.items ?? []).filter((it: Row) => it.gen !== "beats");
    for (const it of kept) {
      const length = (it.to as number) - (it.from as number);
      if (follow(it, "from", "cue", "dt", "beat", times, "text.json", log, fromDt)) {
        it.to = r3((it.from as number) + length);
        count("text.json");
      }
    }
    if (text.preset === undefined && kept.every((it) => "preset" in it)) {
      text.preset = CAPTION_PRESET;
      text.defaults = { y: CAPTION_Y, ...text.defaults };
    }
    const itemPreset =
      typeof text.preset !== "string" || text.preset === CAPTION_PRESET ? CAPTION_PRESET : undefined;
    text.items = [...captions(words, lines, itemPreset, log.wideCaptions), ...kept];
    return text;
  });
  const editFile = join(film, "src/edit.json");
  const edit = existsSync(editFile)
    ? (parseFileJson(readFileSync(editFile, "utf8")) as Record<string, unknown>)
    : undefined;
  commitToolEdits(...lanes);
  if (edit && edit.end !== times.end) {
    edit.end = times.end;
    writeAtomicSync(editFile, `${JSON.stringify(edit, null, 1)}\n`);
  }
  return { moved, ...log, notes: lanes.flatMap((lane) => lane.notes) };
}

const builtTo = (film: string, heard: TimedWord[]): { words: TimedWord[]; from: string } => {
  const kept = join(film, BUILT_WORDS);
  if (existsSync(kept)) {
    const { lost } = parseFileJson(readFileSync(kept, "utf8")) as { lost?: string };
    if (lost)
      throw new BeatsError(
        `the words the picture was timed to could not be put in scene seconds (${lost}): they are under "voice" in ${BUILT_WORDS}, in voice seconds; write them in scene seconds under "words" and remove "lost"`,
      );
    return { words: readWords(kept), from: BUILT_WORDS };
  }
  const byHand = `write the words the scene code was timed to, in scene seconds, to ${BUILT_WORDS} ({"words": [{"w", "s", "e"}]}; a take the picture was built on before any retime has them in its words.json)`;
  let film_: ReturnType<typeof sceneWords>;
  try {
    film_ = sceneWords(film);
  } catch (error) {
    throw new BeatsError(`${(error as Error).message}: ${byHand}`);
  }
  const playsIt = (on: TimedWord[]) => on.length > 0 && sameTake(heard, on);
  if ([voiceMapWords(film), film_.heard, film_.scene].some(playsIt))
    throw new BeatsError(
      `the film already plays this take, so the words its picture was timed to are not on it: ${byHand}`,
    );
  keepBuiltWords(film, film_.scene);
  return { words: film_.scene, from: `the film's voice, now kept in ${BUILT_WORDS}` };
};

function fit(film: string, argv: string[]): string {
  const files: string[] = [];
  const pins: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--pin") pins.push(argv[++i] ?? "");
    else if (argv[i]!.startsWith("-"))
      throw new BeatsError(`unknown beats fit option ${argv[i]} (bun run beats --help)`);
    else files.push(resolve(film, argv[i]!));
  }
  if (files.length !== 1)
    throw new BeatsError(
      `bun run beats fit <new.words.json> [--pin scene=heard]: only the new take's words; what the picture was built to is kept in ${BUILT_WORDS}`,
    );
  if (pictureFollows(film) === "cues")
    throw new BeatsError(
      "this film's picture follows the cues in src/beats.json: bun run beats voice <new.words.json>",
    );
  const next = readWords(files[0]!);
  try {
    const parsed = parsePins(pins);
    const built = builtTo(film, next);
    const words = built.words
      .map((w) => ({ ...w, w: w.w.replace(/\s+/g, "").replace(/—(?=.)/g, "-") }))
      .filter((w) => w.w);
    const text = words.map((w) => w.w).join(" ");
    const onFilm = sameTake(next, voiceMapWords(film));
    const lane = onFilm ? laneWords(film, next) : next;
    const { script, at } = align(
      { lines: [{ id: "built", text, cues: {} }] } as unknown as Sheet,
      next,
      files[0]!,
    );
    const heard = timed(
      script,
      at.map((j) => (j === null ? null : lane[j]!)),
    );
    return fitTiming(
      film,
      words.map((w) => [w.w, w.s, w.e, 0]),
      heard.map((w, i) => (at[i] === null || lane[at[i]!] ? w : null)),
      parsed,
      { from: built.from, onFilm, words: next },
    );
  } catch (error) {
    if (error instanceof BeatsError) throw error;
    throw new BeatsError((error as Error).message);
  }
}

function init(film: string, file: string | undefined, sheetFile: string) {
  if (existsSync(sheetFile))
    throw new BeatsError(
      "src/beats.json is already there: edit its lines and cues, then bun run beats estimate",
    );
  if (!file || !existsSync(file))
    throw new BeatsError(
      "bun run beats init <script.txt>: a text file with one script line per line",
    );
  const lines = readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text, i) => ({ id: `l${i + 1}`, text, cues: {} }));
  if (!lines.length) throw new BeatsError(`${file} has no lines`);
  const sheet: Sheet = { source: "", pace: PACE, lines, words: [], times: {} };
  writeAtomicSync(sheetFile, `${JSON.stringify(sheet, null, 2)}\n`);
  const reader = join(film, "src/beats.ts");
  if (!existsSync(reader)) writeAtomicSync(reader, READER);
  return `wrote src/beats.json (${lines.length} lines) and src/beats.ts\nnext: name the lines and their cues in src/beats.json, then bun run beats estimate`;
}

export function beats(argv: string[], film: string): string {
  if (argv.includes("--help") || argv.includes("-h") || argv[0] === "help") return HELP;
  if (argv[0] === "fit") return fit(film, argv.slice(1));
  const fromDt = argv.includes("--from-dt");
  const unknownFlag = argv.find((a) => a.startsWith("-") && a !== "--from-dt");
  if (unknownFlag)
    throw new BeatsError(`unknown beats option ${unknownFlag} (bun run beats --help)`);
  const [cmd = "show", arg] = argv.filter((a) => !a.startsWith("-"));
  if (fromDt && !["retime", "estimate", "voice"].includes(cmd))
    throw new BeatsError(`--from-dt goes with beats retime, estimate or voice`);
  const sheetFile = join(film, "src/beats.json");
  if (cmd === "init") return init(film, arg && resolve(film, arg), sheetFile);
  if (!["estimate", "voice", "retime", "show", "script"].includes(cmd))
    throw new BeatsError(
      `unknown beats command ${cmd}: init, estimate, voice, fit, retime, show, script or help (bun run beats --help)`,
    );
  if (!existsSync(sheetFile))
    throw new BeatsError(
      "this film has no src/beats.json: bun run beats init <script.txt> starts one (bun run beats --help)",
    );
  const sheet: Sheet = parseFileJson(readFileSync(sheetFile, "utf8")) as Sheet;
  if (cmd === "script") return (sheet.lines ?? []).map((line) => line.text.trim()).join(" ");
  if (cmd === "voice" && !arg) throw new BeatsError("bun run beats voice <words.json>");
  const before = sheet.times ?? {};
  if (cmd === "estimate" || cmd === "voice") {
    if (!sheet.lines?.length) throw new BeatsError("src/beats.json has no lines");
    sheet.words = cmd === "voice" ? fromVoice(sheet, resolve(film, arg!)) : estimate(sheet);
    sheet.times = timesOf(sheet, sheet.words);
    sheet.source = cmd === "voice" ? `voice:${arg}` : "estimate";
  }
  if (!sheet.words?.length)
    throw new BeatsError(
      "no times yet: bun run beats estimate, or bun run beats voice <words.json>",
    );
  if (cmd === "show")
    return [
      ...Object.entries(sheet.times)
        .toSorted((a, b) => a[1] - b[1])
        .map(([k, v]) => `${v.toFixed(2).padStart(7)}  ${k}`),
      `source: ${sheet.source}`,
    ].join("\n");
  const { moved, dragged, early, inverted, wideCaptions, notes } = retime(
    film,
    sheet.times,
    sheet.words,
    sheet.lines,
    fromDt,
  );
  const tight = squeezed(before, sheet.times);
  writeAtomicSync(
    sheetFile,
    `${JSON.stringify({ ...sheet, words: [] }, null, 2).replace(/"words": \[\]/, () => `"words": [\n${sheet.words.map((w) => `    ${JSON.stringify(w)}`).join(",\n")}\n  ]`)}\n`,
  );
  return [
    `${sheet.source}: ${sheet.words.length} words, film ends at ${sheet.times.end} s; rows following cues: ${JSON.stringify(moved)}`,
    ...(dragged.length
      ? [
          `kept ${dragged.length} Studio drag${dragged.length > 1 ? "s" : ""} (dt updated; if you edited dt intentionally in JSON, rerun with --from-dt): ${dragged.join("; ")}`,
        ]
      : []),
    ...(early.length
      ? [
          `placed at 0, the cue plus dt falls before the film's start (dt kept): ${early.join("; ")}`,
        ]
      : []),
    ...(inverted.length
      ? [
          `order inverted after retime, inspect these cues: ${inverted.join("; ")}`,
        ]
      : []),
    ...(wideCaptions.length
      ? [
          `caption line exceeds 9:16 width (${CAPTION_MAX_CHARS} chars): ${wideCaptions.join("; ")}`,
        ]
      : []),
    ...(tight.length
      ? [
          `less time between cues than before, look at what plays there: ${tight.slice(0, 8).join("; ")}${tight.length > 8 ? `; and ${tight.length - 8} more` : ""}`,
        ]
      : []),
    ...notes,
    "next: bun run check, then render the changed span",
  ].join("\n");
}

if (import.meta.main) {
  try {
    console.log(beats(process.argv.slice(2), process.cwd()));
  } catch (error) {
    if (!(error instanceof BeatsError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
}
