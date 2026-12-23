import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_TEXT_PRESET,
  stripSubtitlePunctuation,
  textPresetOf,
} from "../../packages/film-stage/src/titles-catalog.ts";
import { cues as subtitleCues } from "../../packages/live-studio/src/captions.mjs";
import { cliArgs, envTypos, jsonFile, needFilm } from "../../packages/live-studio/src/cli.mjs";
import { TextTimeline } from "../../packages/live-studio/src/contract.ts";
import {
  compileLayerTiming,
  isTornByReorder,
} from "../../packages/live-studio/src/layer-timing.mjs";
import { LINKAGE_KINDS } from "../../packages/live-studio/src/linkage.mjs";
import {
  type NarrationAudio,
  narrationClipLength,
  type NarrationLine,
  narrationLines,
  type NarrationWord,
} from "../../packages/live-studio/src/narration.ts";
import { openSound, pickSoundClip, probeAudio } from "../../packages/live-studio/src/sound.mjs";
import { mapTimeline, mapVoice } from "../../packages/live-studio/src/timing-data.mjs";
import { compileTiming } from "../../packages/live-studio/src/timing.mjs";
import {
  assertInsideDir,
  planVoicePlacements,
  voiceFileOf,
  voiceMapOf,
} from "../../packages/live-studio/src/voice-map.mjs";
import { warp } from "../../packages/live-studio/src/warp.mjs";

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const MIN_NARRATION_GAP = 0.4;
const MIN_HEARD_WORD = 1 / 30;
const TOUCH = 1e-3;

type HeardPiece = {
  word: object;
  uid: number;
  brick: number;
  from: number;
  to: number;
  s: number;
  e: number;
  layerFrom: number;
  layerTo: number;
  left: number;
  own: number;
};

const occurrencesOf = (pieces: HeardPiece[]) => {
  const byWord = new Map<number, HeardPiece[][]>();
  const continues = (a: HeardPiece, b: HeardPiece) =>
    b.s <= a.e + TOUCH && (Math.abs(b.from - a.to) < TOUCH || Math.abs(a.from - b.to) < TOUCH);
  for (const p of [...pieces].sort((a, b) => a.s - b.s)) {
    const takes = byWord.get(p.uid) ?? [];
    const take = takes.find((t) => {
      const last = t.at(-1)!;
      return last.brick === p.brick ? p.layerFrom >= last.layerTo - TOUCH : continues(last, p);
    });
    if (take) take.push(p);
    else takes.push([p]);
    byWord.set(p.uid, takes);
  }
  return [...byWord.values()].flat();
};
const DEFAULT_PRESET_PX =
  typeof textPresetOf(DEFAULT_TEXT_PRESET)?.style?.size === "number"
    ? (textPresetOf(DEFAULT_TEXT_PRESET)!.style.size as number)
    : 75;
export const CAPTION_MAX_LINE_CHARS = Math.max(
  1,
  Math.floor((1080 * 0.9) / (DEFAULT_PRESET_PX * 0.54)),
);

export interface VoiceGap {
  from: number;
  to: number;
  dur: number;
  afterLine: number;
}

type AudioTimeline = NarrationAudio & { voice?: boolean };

export interface StagedDocs {
  audio?: AudioTimeline | null;
  timing?: Record<string, any> | null;
  lines?: NarrationLine[];
  keepSlivers?: boolean;
  evenMuted?: boolean;
}

export const buildVoiceCues = (
  projectDir = process.cwd(),
  minGap = MIN_NARRATION_GAP,
  staged: StagedDocs = {},
) => {
  const { evenMuted = false } = staged;
  const root = resolve(projectDir);
  const voiceWav = assertInsideDir(root, voiceFileOf(root), "Voice audio");
  const mapPath = assertInsideDir(root, voiceMapOf(root), "Voice map");
  const freshLines: NarrationLine[] = planVoicePlacements(root)
    .filter((p) => p.words.length > 0)
    .map((p) => ({
      s: p.spokenStart,
      e: p.spokenEnd,
      text: p.words.map((w) => w.w).join(" "),
      words: p.words,
    }));
  const assembled = existsSync(voiceWav);
  const currentMap =
    existsSync(mapPath) &&
    assembled &&
    statSync(mapPath).mtimeMs + 50 >= statSync(voiceWav).mtimeMs;
  const mapLines = () => {
    const map = jsonFile(mapPath, root);
    const rows = (map.lines?.length ? map.lines : map.words?.length ? [{ words: map.words }] : []) as
      (Partial<NarrationLine> & { speaker?: string })[];
    return rows.map((l) => {
      const words = (l.words ?? []).map((v) =>
        l.speaker === undefined ? v : { speaker: l.speaker, ...v },
      );
      return {
        ...l,
        text: l.text ?? words.map((v) => v.w).join(" "),
        s: l.s ?? words[0]?.s ?? 0,
        e: l.e ?? words.at(-1)?.e ?? 0,
        words,
      };
    });
  };
  const baseLines: NarrationLine[] = staged.lines
    ? staged.lines
    : currentMap
      ? mapLines()
      : freshLines.length > 0
        ? freshLines
        : existsSync(mapPath) && !assembled
          ? mapLines()
          : [];
  let wordCount = 0;
  const tagged = baseLines.map((l) => ({
    ...l,
    words: l.words?.map((v) => ({ ...v, uid: wordCount++, ownS: v.s, own: v.e - v.s })),
  })) as NarrationLine[];

  const editPath = assertInsideDir(root, "src/edit.json", "src/edit.json");
  const edit = existsSync(editPath) ? jsonFile(editPath, root) : {};
  const w = edit.voice?.warp ?? [];
  const heard = (s: number) => warp(w, s, 0, 1);

  const pkgPath = assertInsideDir(root, "package.json", "package.json");
  const conf = existsSync(pkgPath) ? (jsonFile(pkgPath, root)["live-studio"] ?? {}) : {};
  const audioPath = assertInsideDir(
    root,
    conf.soundTimeline ?? "src/timeline/audio.json",
    "Audio timeline",
  );
  const rawAudio: AudioTimeline | null =
    staged.audio ?? (existsSync(audioPath) ? jsonFile(audioPath, root) : null);
  const choicesName = ["choices.json", "sound_choices.json"].find((f) => existsSync(join(root, f)));
  const choicesFile = choicesName ? assertInsideDir(root, choicesName, choicesName) : undefined;
  const choices = (choicesFile ? jsonFile(choicesFile, root) : {}) as Record<
    string,
    { set?: string } | undefined
  >;
  const sound = (() => {
    try {
      return openSound(root, {
        ...conf,
        soundTimeline: conf.soundTimeline ?? "src/timeline/audio.json",
        sfx: conf.sfx ?? "sound/sfx",
      });
    } catch {
      return null;
    }
  })();
  const pickOf = (c: NarrationAudio["sfx"][number] & { try?: string[] }) =>
    pickSoundClip(c, evenMuted ? undefined : choices?.[c.name]);
  const durOf = (file: string) => (existsSync(file) ? (probeAudio(file)?.seconds ?? 0) : 0);
  const laidTo = (evenMuted && staged.lines?.at(-1)?.e) || 0;
  const wavDur = Math.max(durOf(voiceWav), laidTo);
  const durByName = new Map<string, number>();
  const durFor = (name: string) => {
    if (!durByName.has(name)) {
      const file = sound?.fileOf(name) ?? null;
      durByName.set(name, file ? Math.max(durOf(file), laidTo) : wavDur);
    }
    return durByName.get(name)!;
  };
  const mutedTracks = new Set(
    (Array.isArray(rawAudio?.tracks) ? rawAudio.tracks : [])
      .filter((t) => t?.mute && typeof t.id === "string")
      .map((t) => t.id!),
  );
  const narrClips: NarrationAudio["sfx"][number][] = [];
  const mutedClips: NarrationAudio["sfx"][number][] = [];
  for (const c of Array.isArray(rawAudio?.sfx) ? rawAudio.sfx : []) {
    if (!rawAudio?.narration || !c || c.name !== rawAudio.narration) continue;
    const picked = pickOf(c);
    if (!picked) continue;
    if (!evenMuted && (picked.muted || (picked.track && mutedTracks.has(picked.track))))
      mutedClips.push(picked);
    else narrClips.push(picked);
  }
  const projectClip = (c: NarrationAudio["sfx"][number]) =>
    narrationLines(
      tagged,
      { ...rawAudio, narration: c.name, sfx: [c] },
      durFor(c.name),
      !evenMuted,
    );
  const projected = !rawAudio?.narration
    ? narrationLines(tagged, rawAudio, wavDur, true)
    : narrClips.flatMap(projectClip).sort((a, b) => a.s - b.s);
  const maxNarrDur = narrClips.length ? Math.max(...narrClips.map((c) => durFor(c.name))) : wavDur;

  const timingPath = conf.timingTimeline
    ? assertInsideDir(root, conf.timingTimeline, "Timing timeline")
    : null;
  const timing =
    staged.timing ?? (timingPath && existsSync(timingPath) ? jsonFile(timingPath, root) : {});
  const hasEnd = typeof edit.end === "number";
  const camEnd = (() => {
    if (hasEnd) return 0;
    try {
      const camPath = assertInsideDir(root, conf.camTimeline ?? "src/timeline/cam.json", "Camera");
      if (!existsSync(camPath)) return 0;
      const camData = jsonFile(camPath, root);
      const keys = Array.isArray(camData) ? camData : (camData?.keys ?? []);
      return Array.isArray(keys)
        ? Math.max(0, ...keys.map((k: { t?: unknown }) => (typeof k?.t === "number" ? k.t : 0)))
        : 0;
    } catch {
      return 0;
    }
  })();
  const sourceDur = hasEnd
    ? heard(edit.end)
    : Math.max(maxNarrDur, ...projected.map((l) => l.e), camEnd);
  const clampedSourceDur = Math.max(0.1, sourceDur);
  const pictureClock = compileTiming(timing, clampedSourceDur);
  const layerCache = new Map<string, ReturnType<typeof compileLayerTiming>>();
  const compiledLayers = LINKAGE_KINDS.map((kind) => {
    const history = timing.layerKinds?.[kind] ?? timing.layers;
    if (!history) return { kind, clock: pictureClock };
    const key = JSON.stringify([clampedSourceDur, history]);
    let compiled = layerCache.get(key);
    if (!compiled) {
      compiled = compileLayerTiming(timing, clampedSourceDur, kind);
      layerCache.set(key, compiled);
    }
    return { kind, clock: compiled };
  });
  const clock = compiledLayers.find((entry) => entry.kind === "voice")?.clock ?? pictureClock;
  const filmDuration = Math.max(
    clock.duration,
    pictureClock.duration,
    ...compiledLayers.map((entry) => entry.clock.duration),
  );
  const heardLines = !rawAudio?.narration
    ? mapVoice(projected, clock)
    : narrClips.flatMap((c, brick) => {
        const lines = projectClip(c);
        const length = c.length ?? narrationClipLength(c, durFor(c.name));
        const start = c.start ?? 0;
        const rate = c.rate ?? 1;
        const placed = { brick, rate, window: [start, start + length * rate] };
        if (!isTornByReorder(clock, c.at, c.at + length)) {
          const from = clock.outputAt(c.at),
            to = clock.outputAt(c.at + length, "before");
          return mapVoice(lines, clock)
            .filter((l) => l.s >= from - 1e-9 && l.e <= to + 1e-9)
            .map((l) => ({ ...l, ...placed }));
        }
        const shift = clock.outputAt(c.at) - c.at;
        return lines.map((l) => ({
          ...l,
          ...placed,
          torn: true,
          s: l.s + shift,
          e: l.e + shift,
          speed: 1,
          words: l.words.map((v) => ({ ...v, s: v.s + shift, e: v.e + shift })),
        }));
      });
  const heardEnd = (e: number) => (hasEnd ? Math.min(e, filmDuration) : e);
  const pieces: HeardPiece[] = heardLines.flatMap((l: any) =>
    l.words.flatMap((v: any) => {
      const vEnd = heardEnd(v.e);
      if (hasEnd && (v.s >= filmDuration - 1e-3 || vEnd - v.s < 1e-3)) return [];
      const [open, close] = l.window ?? [-Infinity, Infinity];
      const layerFrom = l.torn ? v.s : clock.sourceAt(v.s);
      const layerTo = l.torn ? vEnd : clock.sourceAt(vEnd, "before");
      return [
        {
          word: v,
          uid: v.uid,
          brick: l.brick ?? 0,
          from: Math.max(v.ownS, open),
          to: Math.min(v.ownS + v.own, close),
          s: v.s,
          e: vEnd,
          layerFrom,
          layerTo,
          left: (layerTo - layerFrom) * (l.rate ?? 1),
          own: v.own,
        },
      ];
    }),
  );
  const heardAs = new Map<
    object,
    { s: number; e: number; sounding: number; native: number; sliver: boolean }
  >();
  for (const occurrence of occurrencesOf(pieces)) {
    const left = occurrence.reduce((sum, p) => sum + p.left, 0);
    const { word, own, s } = occurrence[0]!;
    heardAs.set(word, {
      s,
      e: Math.max(...occurrence.map((p) => p.e)),
      sounding: occurrence.reduce((sum, p) => sum + p.e - p.s, 0),
      native: left,
      sliver: own - left > TOUCH && left < MIN_HEARD_WORD - 1e-9 && left < own / 2,
    });
  }
  const mappedLines: (NarrationLine & { speed: number })[] = heardLines
    .flatMap((l: NarrationLine & { speed?: number }) => {
      const end = heardEnd(l.e);
      if (hasEnd && (l.s >= filmDuration - 1e-3 || end - l.s < 1e-3)) return [];
      const words = l.words.flatMap((v) => {
        const whole = heardAs.get(v);
        if (!whole || (whole.sliver && !staged.keepSlivers)) return [];
        const { uid: _uid, ownS: _ownS, own: _own, ...word } = v as NarrationWord & Record<string, unknown>;
        return [
          {
            ...word,
            s: r3(whole.s),
            e: r3(whole.e),
            ...(Math.abs(pictureClock.sourceAt(whole.s) - whole.s) > 0.005 && {
              scene: r3(pictureClock.sourceAt(whole.s)),
            }),
            ...(staged.keepSlivers && {
              sliver: whole.sliver,
              sounding: whole.sounding,
              native: whole.native,
            }),
          },
        ];
      });
      if (l.words.length > 0 && words.length === 0) return [];
      const carried = words.length > 0 && !heardAs.has(l.words[0]!);
      const from = carried ? words[0]!.s : l.s;
      const to = Math.max(end, words.at(-1)?.e ?? end);
      const span = to - from;
      return [
        {
          text: words.length < l.words.length ? words.map((w) => w.w).join(" ") : l.text,
          s: r3(from),
          e: r3(to),
          speed:
            l.speed ??
            (span > 1e-6 ? r3((clock.sourceAt(to, "before") - clock.sourceAt(from)) / span) : 1),
          words,
        },
      ];
    })
    .sort((a, b) => a.s - b.s || a.e - b.e);

  const voiceOff = Boolean(
    (rawAudio && !rawAudio.narration && rawAudio.voice === false) ||
    (rawAudio?.narration && choices?.[rawAudio.narration]?.set === "off"),
  );
  const trackMuted =
    !voiceOff &&
    !narrClips.length &&
    mutedClips.length > 0 &&
    mutedClips.every((c) => Boolean(c.track && mutedTracks.has(c.track)));
  const voiceMuted = trackMuted ? mutedClips[0]!.track! : null;
  const voiceClipMuted = !voiceOff && !narrClips.length && mutedClips.length > 0 && !trackMuted;
  const isVoiceMuted = Boolean(voiceMuted || voiceClipMuted);
  const hasLines = mappedLines.length > 0;
  const lines = voiceOff && !evenMuted ? [] : mappedLines;

  const expectsVoiceAudio =
    !voiceOff &&
    !isVoiceMuted &&
    (rawAudio?.narration ? narrClips.length > 0 : assembled || baseLines.length > 0);
  const wordTimingMissing = expectsVoiceAudio && !baseLines.length;
  const missingAudio = expectsVoiceAudio
    ? rawAudio?.narration
      ? [
          ...new Set(
            narrClips
              .filter((c) => !sound?.fileOf(c.name) || !(durFor(c.name) > 0))
              .map((c) => c.name),
          ),
        ]
      : wavDur > 0
        ? []
        : [relative(root, voiceWav).replaceAll("\\", "/")]
    : [];
  const audioFault = missingAudio.length
    ? `missing or unreadable voice audio: ${missingAudio.join(", ")}. Restore the files; bun run voice:assemble rebuilds the default voice from existing takes`
    : wordTimingMissing
      ? `word timings unavailable for existing voice audio: add or restore ${relative(root, mapPath).replaceAll("\\", "/")} from the existing audio/takes`
      : null;

  const gaps: VoiceGap[] = [];
  let prevEnd = 0;
  lines.forEach((l, idx) => {
    const dur = r3(l.s - prevEnd);
    if (dur >= minGap) gaps.push({ from: r3(prevEnd), to: l.s, dur, afterLine: idx - 1 });
    prevEnd = Math.max(prevEnd, l.e);
  });
  const tail = r3(filmDuration - prevEnd);
  if (!wordTimingMissing && tail >= minGap)
    gaps.push({
      from: r3(prevEnd),
      to: r3(filmDuration),
      dur: tail,
      afterLine: lines.length - 1,
    });

  const takesDir = join(root, "voice/takes");
  const unplaced =
    existsSync(voiceWav) && existsSync(takesDir)
      ? readdirSync(takesDir)
          .filter(
            (f) =>
              /^[^.].*\.(mp3|wav)$/.test(f) &&
              statSync(join(takesDir, f)).mtimeMs > statSync(voiceWav).mtimeMs,
          )
          .map((f) => f.replace(/\.(mp3|wav)$/, ""))
          .sort()
      : [];

  const unlaid =
    !voiceOff &&
    !isVoiceMuted &&
    !rawAudio?.narration &&
    !existsSync(voiceWav) &&
    existsSync(takesDir) &&
    readdirSync(takesDir).some((f) => /^[^.].*\.(mp3|wav)$/.test(f));

  return {
    duration: r3(filmDuration),
    lines,
    gaps,
    unplaced,
    stale: !currentMap && unplaced.length > 0,
    unlaid,
    voiceOff,
    voiceMuted,
    voiceClipMuted,
    hasLines,
    audioFault,
  };
};

const buildWordHighlight = (words: readonly NarrationWord[]): [number, number][] => {
  const out: [number, number][] = [];
  let wordIdx = 0;
  for (const entry of words) {
    const cleaned = stripSubtitlePunctuation(entry.w);
    const tokens = cleaned.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    if (tokens.length === 1) {
      out.push([entry.s, wordIdx]);
    } else {
      const span = Math.max(0, entry.e - entry.s);
      for (let k = 0; k < tokens.length; k++) {
        out.push([r3(entry.s + (span * k) / tokens.length), wordIdx + k]);
      }
    }
    wordIdx += tokens.length;
  }
  return out;
};

function textClockFor(film: string, staged: StagedDocs = {}) {
  const edit = jsonFile(join(film, "src/edit.json"), film);
  if (!Number.isFinite(edit?.end) || edit.end <= 0)
    throw new Error("Set the film end in src/edit.json before exporting caption items.");
  const conf = jsonFile(join(film, "package.json"), film)?.["live-studio"] ?? {};
  const timingPath = conf.timingTimeline
    ? assertInsideDir(film, conf.timingTimeline, "Timing timeline")
    : null;
  const timing =
    staged.timing ?? (timingPath && existsSync(timingPath) ? jsonFile(timingPath, film) : {});
  const sourceEnd = warp(edit.voice?.warp ?? [], edit.end, 0, 1);
  return compileLayerTiming(timing, sourceEnd, "text");
}

export interface CaptionOptions {
  highlight?: boolean;
  maxWords?: number;
  chars?: number;
  maxPause?: number;
  min?: number;
  max?: number;
  gap?: number;
}

function captionsToTextTimeline(
  lines: readonly { words: readonly NarrationWord[]; until?: number }[],
  clock: ReturnType<typeof compileLayerTiming>,
  {
    highlight = true,
    maxWords = 4,
    chars = CAPTION_MAX_LINE_CHARS,
    maxPause = MIN_NARRATION_GAP,
    min = 0.12,
    max,
    gap = 0,
  }: CaptionOptions,
) {
  const layout = { chars, maxWords, maxPause, min, max, gap };
  const items = subtitleCues(lines, undefined, layout).flatMap(({ s, e, text: rawText, words, speaker }) => {
    const text = stripSubtitlePunctuation(rawText);
    if (!text) return [];
    const item: Record<string, unknown> = {
      kind: "text",
      preset: DEFAULT_TEXT_PRESET,
      gen: "voice-cues",
      from: s,
      to: e,
      text,
      ...(speaker !== undefined && { speaker }),
    };
    if (highlight) {
      const cues = buildWordHighlight(words);
      if (cues.length) item.highlight = cues;
    }
    return [item];
  });
  return TextTimeline.parse(mapTimeline("text", { items }, clock, true));
}

function textFromHeard(film: string, path: string, highlight = true) {
  const words: NarrationWord[] = jsonFile(resolve(path), film)?.words;
  if (!Array.isArray(words) || !words.length)
    throw new Error("Expected a sidecar with words[].{w,s,e}");
  for (const [i, word] of words.entries()) {
    if (
      typeof word?.w !== "string" ||
      !word.w.trim() ||
      !Number.isFinite(word.s) ||
      !Number.isFinite(word.e) ||
      word.s < 0 ||
      word.e < word.s ||
      (i > 0 && word.s < words[i - 1]!.s)
    ) {
      throw new Error(
        `Invalid words[${i}]; expected text and ordered, non-negative heard seconds s and e.`,
      );
    }
  }
  const clock = textClockFor(film);
  const latestWordEnd = words.reduce((end, word) => Math.max(end, word.e), 0);
  if (latestWordEnd > clock.duration + 0.001) {
    throw new Error(
      `Heard words end at ${latestWordEnd}s, beyond the text timeline's ${r3(clock.duration)}s. Check the source mix and text linkage.`,
    );
  }
  return captionsToTextTimeline([{ words, until: clock.duration }], clock, { highlight });
}

export function textFromAssembled(
  film: string,
  options: CaptionOptions = {},
  staged: StagedDocs = {},
) {
  const cues = buildVoiceCues(film, MIN_NARRATION_GAP, staged);
  const wordLines = cues.lines.filter((l) => l.words.length > 0);
  if (!wordLines.length) {
    if (cues.audioFault) throw new Error(cues.audioFault);
    throw Object.assign(
      new Error(
        "no timed assembled narration words. Run voice:align and voice:assemble, or use --text-from-heard <mix.wav.words.json>.",
      ),
      { code: "EMPTY" },
    );
  }
  const clock = textClockFor(film, staged);
  return captionsToTextTimeline(
    wordLines.map((l) => ({ words: l.words, until: clock.duration })),
    clock,
    options,
  );
}

const HELP = `The heard second of every narration line, word and silent gap, after the Phrase Bricks in src/timeline/audio.json
and the Speed, Freeze and Cuts in src/timeline/timing.json: where to put a cut, a sound or a title on a word. Run inside
the film.
  bun run voice:cues          [NN] start -> end | text, its words as "heard word" (heard/scene word where a
                              Speed, Freeze or Cut sets the two seconds apart), then GAP lines
  bun run voice:cues --json   the same with every word's seconds
  bun run voice:cues --text [--no-highlight]
      Print editable caption items from assembled narration with the "default" subtitle preset (punctuation stripped, active-word highlight #ffe475), mapped to the text timeline.
  bun run voice:cues --text-from-heard <mix.wav.words.json> [--no-highlight]
      Print editable caption items with the "default" subtitle preset (punctuation stripped, active-word highlight #ffe475), mapped to the text timeline.
      Use words[].{w,s,e} from an aligned voice-only mix starting at film second 0.
      Both caption flags only print JSON. To write the captions of the assembled narration into the film, run
      bun run film text fromVoice (replaces that caption track; track= picks it). Merge --text-from-heard items
      into the current text document with collab read/write text.`;

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = cliArgs(
    HELP,
    ["--json", "--text", "--text-from-heard <words.json>", "--no-highlight"],
    0,
  );
  envTypos(["LIVE_PROJECT"]);
  const textMode = args.includes("--text");
  const captionArg = args.indexOf("--text-from-heard");
  const highlight = !args.includes("--no-highlight");
  if (textMode && captionArg >= 0) {
    console.error("Choose either --text or --text-from-heard, not both.");
    process.exit(2);
  }
  const film = needFilm(process.env.LIVE_PROJECT, { warnProtected: !textMode && captionArg < 0 });
  if (captionArg >= 0) {
    try {
      console.log(JSON.stringify(textFromHeard(film, args[captionArg + 1]!, highlight), null, 2));
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
    process.exit(0);
  }
  if (textMode) {
    try {
      console.log(JSON.stringify(textFromAssembled(film, { highlight }), null, 2));
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
    process.exit(0);
  }
  let cues: ReturnType<typeof buildVoiceCues>;
  try {
    cues = buildVoiceCues(film);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  if (!cues.lines.length) {
    console.error(
      cues.audioFault ??
        (cues.voiceOff
          ? "narration: off (no voice in the mix)"
          : cues.voiceClipMuted
            ? "narration: muted (its clip is disabled in audio.json: the mix leaves the voice out)"
            : cues.voiceMuted
              ? `narration: muted (its clip sits on track ${cues.voiceMuted}, muted in tracks[]: the mix leaves the voice out)`
              : cues.unlaid
                ? "no narration lines on the film yet, but voice/takes has audio: bun run voice:assemble lays them on it"
                : "no timed assembled narration. For an imported voice mix aligned in heard seconds, see voice:cues --text-from-heard. For new takes, bun run voice:gen previews generation."),
    );
  }
  if (cues.lines.length && cues.unlaid)
    console.error(
      "⚠ full_voice.wav is not on the film yet (the mix is silent): lines below sit where bun run voice:assemble will put them",
    );
  if (cues.lines.length && cues.audioFault && !cues.unlaid)
    console.error(`⚠ ${cues.audioFault}. The lines below are planning data, not audible words.`);
  if (cues.lines.length && cues.unplaced.length)
    console.error(
      `⚠ take${cues.unplaced.length > 1 ? "s" : ""} ${cues.unplaced.join(", ")} newer than the film's voice: ${cues.unplaced.length > 1 ? "their" : "its"} words below sit at the old take's place, cut to its length. bun run voice:assemble lays ${cues.unplaced.length > 1 ? "them" : "it"} on the film, then this again`,
    );
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(cues, null, 2));
  } else {
    const wpm = (words: number, secs: number) => Math.round((words * 60) / Math.max(secs, 0.01));
    cues.lines.forEach((l, i) => {
      console.log(
        `[${String(i + 1).padStart(2, "0")}] ${l.s.toFixed(3)}s -> ${l.e.toFixed(3)}s ${String(wpm(l.words.length, l.e - l.s)).padStart(3)} wpm${Math.abs(l.speed - 1) > 0.03 ? ` x${l.speed}` : ""} | ${l.text}`,
      );
      const words = l.words.map(
        (w: NarrationWord & { scene?: number }) =>
          `${[...new Set([w.s, w.scene ?? w.s].map((at) => at.toFixed(2)))].join("/")} ${w.w}`,
      );
      for (let at = 0; at < words.length; at += 8)
        console.log(`       ${words.slice(at, at + 8).join("   ")}`);
    });
    const sped = cues.lines.flatMap((l, i) => (Math.abs(l.speed - 1) > 0.03 ? [i + 1] : []));
    if (sped.length)
      console.error(
        `lines ${sped.join(", ")} play at another speed than spoken (x after the pace): the narration follows the picture's Speed or Freeze there (src/timeline/timing.json layerKinds.voice). Over about 1.1x words blur; keep the voice at x1 unless that is the effect`,
      );
    for (const g of cues.gaps)
      console.log(`  GAP ${g.from.toFixed(3)}s -> ${g.to.toFixed(3)}s (${g.dur.toFixed(3)}s)`);
    if (cues.lines.length > 1) {
      const words = cues.lines.reduce((n, l) => n + l.words.length, 0);
      const span =
        Math.max(...cues.lines.map((l) => l.e)) - Math.min(...cues.lines.map((l) => l.s));
      console.log(
        `pace: ${wpm(words, span)} wpm from the first word to the last, pauses included (narrated documentaries: about 120-160)`,
      );
    }
  }
  if (cues.lines.length && !process.argv.includes("--json"))
    console.error(
      `next: bun run at ${cues.lines[0].s} converts a heard word second to scene seconds; check the sound layer's linkage before placing it in src/timeline/audio.json, then bun run check`,
    );
}
