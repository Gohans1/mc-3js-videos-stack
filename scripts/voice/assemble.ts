import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseFileJson } from "../../packages/live-studio/src/file-json.ts";
import { cliArgs, envTypos, jsonFile, needFilm } from "../../packages/live-studio/src/cli.mjs";
import { SoundTimeline } from "../../packages/live-studio/src/contract.ts";
import {
  MOUTH_MAP,
  speakingTakes,
  writeMouthMap,
} from "../../packages/live-studio/src/mouth-map.mjs";
import { startJob } from "../../packages/live-studio/src/tell.mjs";
import { compactJson } from "../../packages/live-studio/src/timeline_file.mjs";
import {
  assertInsideDir,
  planVoicePlacements,
  voiceFileOf,
  voiceFilterGraph,
  type VoicePlacement,
  voiceMapOf,
} from "../../packages/live-studio/src/voice-map.mjs";
import {
  BUILT_WORDS,
  pictureFollows,
  sameTake,
  voiceMapWords,
  writeVoiceMap,
} from "../built-words.ts";

const r3 = (x: number) => Math.round(x * 1000) / 1000;
let tmpSeq = 0;
const nextTmp = () => `${process.pid}.${Date.now()}.${++tmpSeq}`;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const assertInsideFilm = (root: string, target: string, label: string) => {
  try {
    return assertInsideDir(root, target, label);
  } catch (err) {
    throw new Error(`${label} must stay inside film directory: ${(err as Error).message}`);
  }
};

const findNarrationOffChoice = (root: string, narrationName: string): string | null => {
  for (const name of ["choices.json", "sound_choices.json"]) {
    const p = join(root, name);
    if (!existsSync(p)) continue;
    assertInsideFilm(root, p, name);
    let raw: Record<string, { set?: unknown }>;
    try {
      raw = parseFileJson(readFileSync(p, "utf8")) as Record<string, { set?: unknown }>;
    } catch (err) {
      throw new Error(`Invalid JSON in ${name}: ${(err as Error).message}`);
    }
    if (isPlainObject(raw) && raw[narrationName]?.set === "off") return name;
  }
  return null;
};

interface TakeEntry {
  id: string;
  t?: number;
  start?: number;
  text?: string;
  [k: string]: unknown;
}
interface AudioClip {
  at: number;
  start?: number;
  length?: number;
  name: string;
  gain: number;
  rate?: number;
  dialogue?: boolean;
  track?: string;
  gainKeys?: unknown[];
  [k: string]: unknown;
}
interface AudioTrack {
  id: string;
  name: string;
  mute?: boolean;
  lock?: boolean;
}
interface AudioDoc {
  narration?: string;
  voiceGain?: number;
  beds: unknown[];
  sfx: AudioClip[];
  tracks?: AudioTrack[];
  [k: string]: unknown;
}

const writeAtomicText = async (target: string, content: string) => {
  mkdirSync(dirname(target), { recursive: true });
  const part = `${target}.${nextTmp()}.part`;
  try {
    writeFileSync(part, content, "utf8");
    await replaceWithRetry(part, target);
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
};

const replaceWithRetry = async (fresh: string, target: string) => {
  for (let i = 0; i < 20; i++) {
    try {
      renameSync(fresh, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (i === 19 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw err;
      await new Promise((done) => setTimeout(done, 50));
    }
  }
};

const isUntouchedClip = (c: AudioClip) =>
  Math.abs(c.at - (c.start ?? 0)) < 1e-6 &&
  (c.rate ?? 1) === 1 &&
  c.dialogue !== false &&
  !c.gainKeys?.length &&
  !c.pitch &&
  !c.changePitch &&
  !c.reverse &&
  (!c.voiceFilter || c.voiceFilter === "none") &&
  !c.voiceStrength &&
  !(Array.isArray(c.filters) && c.filters.length) &&
  !c.pan &&
  !c.fadeIn &&
  !c.fadeOut &&
  !(Array.isArray(c.try) && c.try.length) &&
  !(Array.isArray(c.beats) && c.beats.length) &&
  !c.duck &&
  !c.duckRelease;

const isPristineNarrationClips = (
  clips: AudioClip[],
  expected: readonly Pick<VoicePlacement, "start" | "spokenEnd" | "naturalEnd">[],
  assembled: boolean,
) => {
  if (clips.length === 0) return !assembled;
  if (!clips.every(isUntouchedClip)) return false;
  if (clips.length === 1) {
    const c = clips[0];
    if (Math.abs(c.at) < 1e-6 && Math.abs(c.start ?? 0) < 1e-6) {
      if (c.length === undefined) return true;
      if (!assembled && expected.length > 1) {
        const firstEnd = Math.max(
          expected[0].spokenEnd,
          Math.min(expected[0].naturalEnd, expected[1].start),
        );
        if (c.length > r3(firstEnd - expected[0].start) + 0.25) return true;
      }
    }
  }
  return (
    clips.length === expected.length &&
    clips.every((c, i) => {
      const p = expected[i];
      const end = Math.max(p.spokenEnd, Math.min(p.naturalEnd, expected[i + 1]?.start ?? Infinity));
      return (
        Math.abs(c.at - p.start) < 1e-6 &&
        Math.abs((c.start ?? 0) - p.start) < 1e-6 &&
        c.length === r3(Math.max(0.05, end - p.start)) &&
        c.gain === clips[0].gain &&
        c.track === clips[0].track
      );
    })
  );
};

const takeOfClip = (clip: AudioClip, layout: readonly VoicePlacement[]) => {
  const start = clip.start ?? 0;
  return layout.find((p) => start >= p.start - 1e-6 && start < p.naturalEnd - 1e-6);
};

const retargetBrick = (
  clip: AudioClip,
  previous: readonly VoicePlacement[],
  placed: readonly VoicePlacement[],
) => {
  const start = clip.start ?? 0;
  const old = takeOfClip(clip, previous);
  if (!old) return clip;
  const next = placed.find((p) => p.id === old.id);
  if (!next) return null;
  if (old.start === next.start && old.naturalEnd === next.naturalEnd) return clip;
  const newStart = r3(next.start + start - old.start);
  const available = r3(next.naturalEnd - newStart);
  if (available <= 0) return null;
  const rate = clip.rate ?? 1;
  let length = clip.length;
  if (length !== undefined && start + length * rate <= old.naturalEnd + 1e-6) {
    length =
      Math.abs(start - old.start) < 1e-6 && Math.abs(start + length * rate - old.naturalEnd) < 1e-6
        ? available / rate
        : Math.min(length, available / rate);
  }
  return { ...clip, start: newStart, ...(length !== undefined && { length: r3(length) }) };
};

interface EditDoc {
  end?: number;
  voice?: { lines: [number, number][]; edits: Record<string, unknown>; warp: [number, number][] };
  takes?: TakeEntry[];
  [k: string]: unknown;
}

const parseNonNegSecArg = (args: readonly string[], flag: string): number | undefined => {
  let val: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a !== flag && !a.startsWith(`${flag}=`)) continue;
    const raw = a.startsWith(`${flag}=`) ? a.slice(flag.length + 1) : args[++i];
    const n = Number(raw);
    if (raw === undefined || raw === "" || !Number.isFinite(n) || n < 0) {
      throw new Error(
        `${flag} takes a non-negative number of seconds, got ${JSON.stringify(raw ?? "")}`,
      );
    }
    val = n;
  }
  return val;
};

const TIMING_BOUNDS_FIELDS = new Set(["from", "to", "at", "start", "length"]);
const isPreExistingTimingBoundsIssue = (
  rawAudio: Record<string, unknown>,
  issue: {
    code: string;
    path: readonly PropertyKey[];
    message: string;
  },
) => {
  const listName = issue.path[0];
  if (listName !== "beds" && listName !== "sfx") return false;
  const idx = issue.path[1];
  if (typeof idx !== "number") return false;
  const list = rawAudio[listName];
  const row = Array.isArray(list) ? (list[idx] as Record<string, unknown> | null) : null;
  if (!row || typeof row !== "object") return false;
  if (
    issue.path.length === 2 &&
    issue.code === "custom" &&
    issue.message === "to must come after from"
  ) {
    return (
      typeof row.from === "number" &&
      Number.isFinite(row.from) &&
      typeof row.to === "number" &&
      Number.isFinite(row.to)
    );
  }
  const field = issue.path[2];
  if (issue.path.length !== 3 || typeof field !== "string" || !TIMING_BOUNDS_FIELDS.has(field)) {
    return false;
  }
  const val = row[field];
  return (
    typeof val === "number" &&
    Number.isFinite(val) &&
    (issue.code === "custom" || issue.code === "too_small" || issue.code === "too_big")
  );
};

const loadAndValidateInputs = (root: string, forceClips = false, gap?: number) => {
  const editPath = join(root, "src/edit.json");
  assertInsideFilm(root, editPath, "src/edit.json");
  const rawEdit = jsonFile(editPath, root);
  if (!isPlainObject(rawEdit)) {
    throw new Error("src/edit.json must be a JSON object");
  }
  if (
    rawEdit.end !== undefined &&
    (typeof rawEdit.end !== "number" || !Number.isFinite(rawEdit.end) || rawEdit.end < 0)
  ) {
    throw new Error('src/edit.json "end" must be a non-negative finite number');
  }
  if (rawEdit.voice !== undefined && !isPlainObject(rawEdit.voice)) {
    throw new Error('src/edit.json "voice" must be an object');
  }
  if (rawEdit.takes !== undefined) {
    if (!Array.isArray(rawEdit.takes)) {
      throw new Error('src/edit.json "takes" must be an array');
    }
    const seenIds = new Set<string>();
    for (const k of rawEdit.takes) {
      if (isPlainObject(k) && typeof k.id === "string") {
        if (seenIds.has(k.id)) {
          throw new Error(
            `Duplicate take id "${k.id}" in src/edit.json takes: each take id must be unique`,
          );
        }
        seenIds.add(k.id);
      }
    }
  }
  const edit = rawEdit as EditDoc;

  const pkgPath = join(root, "package.json");
  assertInsideFilm(root, pkgPath, "package.json");
  let conf: Record<string, unknown> = {};
  if (existsSync(pkgPath)) {
    const rawPkg = jsonFile(pkgPath, root);
    if (!isPlainObject(rawPkg)) throw new Error("package.json must be a JSON object");
    const rawConf = rawPkg["live-studio"];
    if (rawConf !== undefined) {
      if (!isPlainObject(rawConf)) throw new Error('package.json "live-studio" must be an object');
      conf = rawConf;
    }
    if (
      conf.soundTimeline !== undefined &&
      (typeof conf.soundTimeline !== "string" || !conf.soundTimeline.trim())
    ) {
      throw new Error('package.json "live-studio".soundTimeline must be a non-empty string');
    }
    if (conf.soundSources !== undefined && !isPlainObject(conf.soundSources)) {
      throw new Error('package.json "live-studio".soundSources must be an object');
    }
  }

  const audioRel = (conf.soundTimeline as string | undefined) ?? "src/timeline/audio.json";
  const audioPath = join(root, audioRel);
  assertInsideFilm(root, audioPath, "Audio timeline path");
  let audio: AudioDoc | null = null;
  if (existsSync(audioPath)) {
    const rawAudio = jsonFile(audioPath, root);
    if (!isPlainObject(rawAudio)) throw new Error(`${audioRel} must be a JSON object`);
    if (rawAudio.narration !== undefined && typeof rawAudio.narration !== "string") {
      throw new Error(`${audioRel} "narration" must be a string`);
    }
    if (
      rawAudio.voiceGain !== undefined &&
      (typeof rawAudio.voiceGain !== "number" || !Number.isFinite(rawAudio.voiceGain))
    ) {
      throw new Error(`${audioRel} "voiceGain" must be a finite number`);
    }
    if (rawAudio.sfx !== undefined && !Array.isArray(rawAudio.sfx)) {
      throw new Error(`${audioRel} "sfx" must be an array`);
    }
    if (rawAudio.tracks !== undefined && !Array.isArray(rawAudio.tracks)) {
      throw new Error(`${audioRel} "tracks" must be an array`);
    }
    const checked = SoundTimeline.safeParse({ beds: [], sfx: [], ...rawAudio });
    if (!checked.success) {
      const nonNarrationIssues = checked.error.issues.filter(
        (issue) =>
          !(
            issue.code === "custom" &&
            issue.path[0] === "sfx" &&
            issue.path[2] === "track" &&
            Array.isArray(rawAudio.sfx) &&
            rawAudio.sfx[Number(issue.path[1])]?.name === rawAudio.narration
          ),
      );
      const fatalIssues = nonNarrationIssues.filter(
        (issue) => !isPreExistingTimingBoundsIssue(rawAudio, issue),
      );
      if (fatalIssues.length)
        throw new Error(
          `${audioRel}: ${fatalIssues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        );
      const timingWarnings = nonNarrationIssues.filter((issue) =>
        isPreExistingTimingBoundsIssue(rawAudio, issue),
      );
      if (timingWarnings.length) {
        console.error(
          `warning: ${audioRel} has pre-existing out-of-range timing bounds (run beats voice or beats retime after assembly): ${timingWarnings.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        );
      }
    }
    audio = rawAudio as AudioDoc;
  }

  if (conf.soundSources !== undefined) {
    const narKey = audio?.narration || "narration";
    const srcVal = (conf.soundSources as Record<string, unknown>)[narKey];
    if (srcVal !== undefined && (typeof srcVal !== "string" || !srcVal.trim())) {
      throw new Error(
        `package.json "live-studio".soundSources.${narKey} must be a non-empty string`,
      );
    }
  }

  assertInsideFilm(root, join(root, "voice/takes"), "Voice takes path");
  const outWav = voiceFileOf(root);
  assertInsideFilm(root, outWav, "Output path");
  const voiceMapPath = voiceMapOf(root);
  assertInsideFilm(root, voiceMapPath, "Voice map path");
  const mouthMapPath = join(root, MOUTH_MAP);
  assertInsideFilm(root, mouthMapPath, "Mouth map path");

  const placed = planVoicePlacements(root, {
    strict: true,
    ...(gap !== undefined ? { gap } : {}),
  });
  const sortedPlaced = [...placed].sort(
    (a, b) => a.start - b.start || a.spokenStart - b.spokenStart,
  );
  for (let i = 1; i < sortedPlaced.length; i++) {
    const prev = sortedPlaced[i - 1];
    const curr = sortedPlaced[i];
    if (Math.abs(curr.start - prev.start) <= 0.01 || curr.start < prev.spokenEnd - 0.01) {
      throw new Error(
        `Overlapping voice takes "${prev.id}" (${prev.start}s..${prev.spokenEnd}s) and "${curr.id}" (starts ${curr.start}s): move "${curr.id}" after ${prev.spokenEnd}s or omit its t to pack sequentially`,
      );
    }
  }

  const effectiveNarrationName =
    audio?.narration || (audio && forceClips && sortedPlaced.length ? "narration" : undefined);
  const choicesOff = effectiveNarrationName
    ? findNarrationOffChoice(root, effectiveNarrationName)
    : null;

  return {
    editPath,
    edit,
    audioPath,
    audio,
    outWav,
    voiceMapPath,
    mouthMapPath,
    placed: sortedPlaced,
    choicesOff,
  };
};

export const runAssemble = async (
  opts: { cwd?: string; args?: string[]; gap?: number; pad?: number } = {},
) => {
  const root = resolve(opts.cwd ?? process.cwd());
  const args = opts.args ?? process.argv.slice(2);
  const forceClips = args.includes("--clips");
  const gap = opts.gap ?? parseNonNegSecArg(args, "--gap");
  if (gap !== undefined && (!Number.isFinite(gap) || gap < 0)) {
    throw new Error(`--gap takes a non-negative number of seconds, got ${String(gap)}`);
  }
  const pad = opts.pad ?? parseNonNegSecArg(args, "--pad") ?? 0.5;
  if (!Number.isFinite(pad) || pad < 0) {
    throw new Error(`--pad takes a non-negative number of seconds, got ${String(pad)}`);
  }

  const {
    editPath,
    edit,
    audioPath,
    audio,
    outWav,
    voiceMapPath,
    mouthMapPath,
    placed,
    choicesOff,
  } = loadAndValidateInputs(root, forceClips, gap);
  const follows = pictureFollows(root);
  const changed = !sameTake(
    voiceMapWords(root),
    placed.flatMap((p) => p.words),
  );
  const priorMap = (() => {
    try {
      return parseFileJson(readFileSync(voiceMapPath, "utf8"));
    } catch {
      return null;
    }
  })();
  const previous = priorMap?.placements;
  const layout =
    Array.isArray(previous) &&
    previous.every(
      (p) =>
        p &&
        typeof p.id === "string" &&
        [p.start, p.spokenEnd, p.naturalEnd].every(Number.isFinite),
    )
      ? previous
      : placed;
  const refreshClips =
    forceClips ||
    isPristineNarrationClips(
      (audio?.sfx ?? []).filter((c) => c.name === audio?.narration),
      layout,
      existsSync(outWav),
    );

  const lines: [number, number][] = placed.map((p) => [p.spokenStart, p.spokenEnd]);
  if (
    !forceClips &&
    !refreshClips &&
    layout === placed &&
    existsSync(outWav) &&
    audio?.sfx?.some((c) => c.name === audio.narration)
  ) {
    const oldLines =
      edit.voice?.lines ?? priorMap?.lines?.map((l: { s: number; e: number }) => [l.s, l.e]);
    if (JSON.stringify(oldLines) !== JSON.stringify(lines)) {
      throw new Error(
        "No previous assembly layout for these edited bricks: audio was kept. bun run voice:assemble --clips rebuilds the bricks and replaces hand edits",
      );
    }
  }
  const maxNeed = placed.length ? r3(Math.max(...placed.map((p) => p.naturalEnd)) + pad) : 1;
  const end = Math.max(edit.end ?? 0, maxNeed);
  if (follows !== "built" || edit.end === undefined) edit.end = end;

  mkdirSync(dirname(outWav), { recursive: true });
  const { inputs, filter } = voiceFilterGraph(placed, end);
  const freshWav = `${outWav}.${nextTmp()}.new.wav`;
  try {
    if (!filter) {
      const ff = spawnSync(
        "ffmpeg",
        [
          "-nostdin",
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-t",
          String(end),
          "-i",
          "anullsrc=r=48000:cl=mono",
          "-c:a",
          "pcm_s16le",
          freshWav,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000, windowsHide: true },
      );
      if (ff.error || ff.status !== 0) {
        const msg = ff.error?.message || ff.stderr?.trim() || `exit ${ff.status}`;
        throw new Error(`ffmpeg silence failed: ${msg}`);
      }
    } else {
      const ff = spawnSync(
        "ffmpeg",
        [
          "-nostdin",
          "-v",
          "error",
          "-y",
          ...inputs,
          "-filter_complex",
          filter,
          "-map",
          "[out]",
          "-t",
          String(end),
          "-ac",
          "1",
          "-c:a",
          "pcm_s16le",
          freshWav,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, windowsHide: true },
      );
      if (ff.error || ff.status !== 0) {
        const msg = ff.error?.message || ff.stderr?.trim() || `exit ${ff.status}`;
        throw new Error(`ffmpeg voice assemble failed: ${msg}`);
      }
    }
    await replaceWithRetry(freshWav, outWav);
  } catch (err) {
    rmSync(freshWav, { force: true });
    throw err;
  }

  edit.voice = {
    edits: edit.voice?.edits ?? {},
    warp: edit.voice?.warp ?? [],
    ...edit.voice,
    lines,
  };
  await writeAtomicText(editPath, JSON.stringify(edit, null, 1) + "\n");
  const { unkept: unplaced } = writeVoiceMap(root, voiceMapPath, placed);
  const unkept =
    unplaced ??
    (follows === "built" && changed && !existsSync(join(root, BUILT_WORDS))
      ? "renders/live/voice_map.json, which held them, was missing"
      : undefined);
  const onScreen = speakingTakes(root);
  if (onScreen.length || existsSync(mouthMapPath)) writeMouthMap(root);
  const unshaped = onScreen.filter((k) => !k.fresh).map((k) => k.id);

  let bricksWritten = 0;
  let recut = false;
  const dropped: AudioClip[] = [];
  let narrationName = audio?.narration;
  if (audio) {
    if (!narrationName && forceClips && placed.length) {
      narrationName = "narration";
      audio.narration = narrationName;
    }
    if (narrationName) {
      const existing = (audio.sfx ?? []).filter((c) => c.name === narrationName);
      let repairedTracks = false;
      if (
        audio.tracks &&
        existing.some((c) => c.track && !audio.tracks!.some((t) => t.id === c.track))
      ) {
        if (!audio.tracks.some((t) => t.id === "voice"))
          audio.tracks.unshift({ id: "voice", name: "Voice" });
        for (const c of existing) {
          if (c.track && !audio.tracks.some((t) => t.id === c.track)) {
            c.track = "voice";
            repairedTracks = true;
          }
        }
      }
      const rebuild = (placed.length > 0 || existing.length > 0) && refreshClips;
      const retarget = !rebuild && layout === previous;
      const unclipped = rebuild
        ? placed
        : retarget && existing.length
          ? placed.filter((p) => !layout.some((old) => old.id === p.id))
          : [];
      const bricks = () => {
        const baseGain = existing[0]?.gain ?? audio.voiceGain ?? 0;
        let trackId = existing[0]?.track;
        if (Array.isArray(audio.tracks)) {
          const validExisting = trackId && audio.tracks.some((t) => t.id === trackId);
          if (!validExisting) {
            const found = audio.tracks.find((t) => t.id === "voice");
            if (found) trackId = found.id;
            else {
              audio.tracks.unshift({ id: "voice", name: "Voice" });
              trackId = "voice";
            }
          }
        }
        return unclipped.map((p): AudioClip => {
          const nextStart = placed[placed.indexOf(p) + 1]?.start ?? end;
          const clipEnd = Math.max(p.spokenEnd, Math.min(p.naturalEnd, nextStart));
          const length = r3(Math.max(0.05, clipEnd - p.start));
          return {
            at: p.start,
            start: p.start,
            length,
            name: narrationName!,
            gain: baseGain,
            dialogue: true,
            ...(trackId ? { track: trackId } : {}),
          };
        });
      };
      recut =
        !refreshClips &&
        existing.some((c) => {
          if (!retarget) return true;
          const old = takeOfClip(c, layout);
          const next = old && placed.find((p) => p.id === old.id);
          return next && Math.abs(next.naturalEnd - next.start - (old.naturalEnd - old.start)) > 1e-6;
        });
      if (rebuild || retarget) {
        const added = unclipped.length ? bricks() : [];
        audio.sfx = rebuild
          ? [...added, ...(audio.sfx ?? []).filter((c) => c.name !== narrationName)]
          : [
              ...(audio.sfx ?? []).flatMap((c) => {
                if (c.name !== narrationName) return [c];
                const remapped = retargetBrick(c, layout, placed);
                if (!remapped) dropped.push(c);
                return remapped ? [remapped] : [];
              }),
              ...added,
            ];
        if (placed.length > 0 && audio.voice === false) audio.voice = true;
        await writeAtomicText(audioPath, compactJson(audio) + "\n");
        bricksWritten = added.length;
      } else if (repairedTracks) {
        await writeAtomicText(audioPath, compactJson(audio) + "\n");
      }
    }
  }

  return {
    outWav,
    lines,
    bricksWritten,
    unshaped,
    narrationName,
    choicesOff,
    follows,
    unkept,
    oldCuts: changed && recut,
    dropped,
  };
};

const HELP = `Lays the narration takes (voice/takes/<id>.mp3|wav with <file>.words.json) onto the film: writes full_voice.wav, the
lines in src/edit.json voice.lines, renders/live/voice_map.json and one draggable Phrase Brick per take in
src/timeline/audio.json. Run inside the film, after bun run voice:gen.
  bun run voice:assemble
  A take under a new id gets a brick of its own at the old gain; hand-moved bricks of the other takes stay.
  --clips       rewrite the Phrase Bricks even where they were moved by hand; also needed when changed takes belong to an older assembly with no saved layout
  --gap <sec>   override silence gap between sequential takes (default 0.4, or src/edit.json voice.gap; e.g. 0.05 for tight Shorts)
  --pad <sec>   trailing silence padded after the last take (default 0.5)
Next: bun run voice:cues for the heard second of every line, word and gap.`;

const expandFlagEq = (rawArgs: readonly string[], flags: readonly string[]) =>
  rawArgs.flatMap((a) => {
    for (const f of flags) {
      if (a.startsWith(`${f}=`)) return [f, a.slice(f.length + 1)];
    }
    return [a];
  });

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cleanArgs: string[] = cliArgs(
    HELP,
    ["--clips", "--gap SEC", "--pad SEC"],
    0,
    expandFlagEq(process.argv.slice(2), ["--gap", "--pad"]),
  );
  envTypos(["LIVE_PROJECT"]);
  const film = needFilm(process.env.LIVE_PROJECT);
  const ended = await startJob(film, "voice:assemble", {
    surface: "sound",
    say: "Assembling voice takes onto full_voice.wav",
  });
  let res: Awaited<ReturnType<typeof runAssemble>>;
  try {
    res = await runAssemble({ cwd: film, args: cleanArgs });
  } catch (err) {
    const msg = (err as Error).message || String(err);
    await ended({ say: `voice:assemble failed: ${msg}`.slice(0, 200), level: "fail" });
    console.error(msg);
    process.exit(1);
  }
  await ended({
    say: `Assembled ${res.lines.length} voice takes (${res.bricksWritten} phrase bricks)`,
    level: res.unshaped.length ? "warn" : "ok",
  });
  const voiceRel = relative(film, res.outWav).replaceAll("\\", "/") || "full_voice.wav";
  const voiceLabel =
    voiceRel === "assets/public/agent/full_voice.wav" ? "full_voice.wav" : voiceRel;
  console.log(voiceLabel, res.lines.length, "takes,", res.bricksWritten, "phrase bricks");
  if (res.choicesOff && res.narrationName)
    console.log(
      `note: narration "${res.narrationName}" is set to "off" in ${res.choicesOff} (studio mix mutes it until changed)`,
    );
  if (res.unshaped.length)
    console.log(
      `takes said on screen without mouth shapes (${res.unshaped.join(", ")}): bun run voice:lips`,
    );
  if (res.dropped.length)
    console.log(
      `narration clips of takes no longer in edit.json were removed${res.bricksWritten ? " (new ones laid at the old gain)" : ""}, their cuts not carried over: ${res.dropped
        .map((c) => `at ${c.at} s (${c.length ?? "to the end"} s long, gain ${c.gain ?? 0})`)
        .join("; ")}`,
    );
  if (res.unkept)
    console.log(
      `WARN the words the picture was timed to could not be kept (${res.unkept}): before beats fit, write them in scene seconds to ${BUILT_WORDS}`,
    );
  const picture = {
    cues: "bun run beats voice renders/live/voice_map.json (the cue rows follow the new words), then bun run render clip",
    built:
      "bun run beats fit renders/live/voice_map.json (retimes the built picture to this take; safe to run again), then bun run check and render the changed span",
    voice:
      "bun run voice:cues for the second of every line and word; hear it: bun run studio. The draft video gets the new voice through bun run render clip (the picture follows the voice, so every chunk) then bun run mix renders/draft_video.mp4",
  }[res.follows];
  const nextLine = res.unshaped.length
    ? `next: bun run voice:lips to add mouth shapes (${res.unshaped.join(", ")}), then ${picture}`
    : res.lines.length === 0
      ? "next: add takes in src/edit.json and run bun run voice:gen"
      : res.oldCuts
        ? "next: the narration clips in audio.json still carry the cuts made by hand for the old take: bun run voice:assemble --clips lays the new take on new ones (those edits are replaced)"
        : `next: ${picture}`;
  console.log(nextLine);
}
