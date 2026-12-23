import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { trimSource } from "../../app/sound/retime.ts";
import { compileLayerTiming } from "../layer-timing.mjs";
import { LINKAGE_DEFAULTS, recordLinkage, timingPlan } from "../linkage.mjs";
import { narrationClipLength } from "../narration.ts";
import { atomicWriteJsonSync } from "../safe-fs.mjs";
import { compileTiming, joinRanges } from "../timing.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { warp } from "../warp.mjs";
import { isPlainObject, OpError, parseTimeValue, stripBom, UsageError } from "./args.mjs";
import { sortCamKeys, sortShots } from "./cam-shots.mjs";
import { readEditConfig, readPackageConfig, resolveDocName, validateDocSchema } from "./registry.mjs";
import { probeClipDuration } from "./timing-algebra.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000;
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
const MIN_SEG = 0.01;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SPEECH_CUT_LINKAGE = { ...LINKAGE_DEFAULTS, audio: true };
const MAX_TRIM_SEC = 1 / 30;
const LANE_KINDS = { text: "text", openfilm: "overlays", adjustment: "adjustment" };

export const DEFAULT_FILLERS = ["um", "uh", "erm", "hmm", "uhh", "umm", "you know"];

const assertSafeInput = (val, seen = new Set(), label = "parameter") => {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) {
      throw new UsageError(`Non-finite number (${val}) in ${label}`);
    }
    return;
  }
  if (!val || typeof val !== "object" || seen.has(val)) return;
  seen.add(val);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) assertSafeInput(val[i], seen, label);
    return;
  }
  for (const key of Object.getOwnPropertyNames(val)) {
    if (FORBIDDEN_KEYS.has(key)) throw new UsageError(`Forbidden parameter key "${key}"`);
    assertSafeInput(val[key], seen, key);
  }
};

const isDryRunCtx = (params, ctx) => Boolean(params?.dryRun || ctx?.dryRun);

const normalizeToken = (w) =>
  String(w ?? "")
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const tokenizeText = (text) =>
  String(text ?? "")
    .replace(/\[[^\]]*\]/g, " ")
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean);

const compileRegexSafe = (pattern) => {
  try {
    return new RegExp(pattern, "i");
  } catch (err) {
    throw new UsageError(`Invalid regex "${pattern}": ${err.message}`);
  }
};

const readDocSafe = async (ctx, name) => {
  if (typeof ctx?.readOrDefault === "function") return await ctx.readOrDefault(name);
  if (typeof ctx?.read === "function") {
    const got = await ctx.read(name);
    if (got?.data !== undefined && got?.data !== null) return got;
  }
  return { version: null, data: null, exists: false };
};

const loadClockContext = async (ctx) => {
  if (typeof ctx?.loadTimingBundle === "function") {
    const bundle = await ctx.loadTimingBundle();
    const pictureClock = compileTiming(bundle.timing ?? {}, bundle.duration);
    return { ...bundle, pictureClock };
  }
  const projectDir = ctx?.projectDir ?? process.cwd();
  const edit = readEditConfig(projectDir);
  const voiceWarp = edit.voice?.warp ?? [];
  const timingRes = await readDocSafe(ctx, "timing");
  const shotsRes = await readDocSafe(ctx, "shots");
  const camRes = await readDocSafe(ctx, "cam");
  const camKeys = Array.isArray(camRes?.data) ? camRes.data : (camRes?.data?.keys ?? []);
  const fallbackCamMax = camKeys.reduce((m, k) => Math.max(m, k?.t ?? 0), 0);
  const duration =
    typeof edit.end === "number" ? warp(voiceWarp, edit.end, 0, 1) : Math.max(fallbackCamMax, 60);
  const timing = timingRes?.data ?? {};
  const shots = Array.isArray(shotsRes?.data) ? shotsRes.data : [];
  const pictureClock = compileTiming(timing, duration);
  return { timing, shots, edit, duration, pictureClock };
};

const resolveTimeSec = async (val, ctx, clock = "scene", { allowNegative = false } = {}) => {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) throw new UsageError(`Invalid time value: ${val}`);
    if (!allowNegative && val < 0) throw new UsageError(`Time value cannot be negative: ${val}`);
    return val;
  }
  if (typeof ctx?.resolveTime === "function") {
    return await ctx.resolveTime(val, clock, { allowNegative });
  }
  return parseTimeValue(val, { allowNegative });
};

const validateSpeakerName = (rawName, label = "speaker") => {
  const name = String(rawName ?? "").trim();
  if (!name || FORBIDDEN_KEYS.has(name) || name === "." || name === "..") {
    throw new UsageError(`Invalid ${label} name ${JSON.stringify(rawName)}`);
  }
  return name;
};

const resolveVoiceMapFile = (ctx, overridePath, { mustExist = true } = {}) => {
  const projectDir = ctx?.projectDir ?? process.cwd();
  const rel = overridePath || "renders/live/voice_map.json";
  const abs = assertInsideDir(projectDir, rel, "Voice map");
  if (mustExist && !existsSync(abs)) {
    throw new OpError(`voice_map.json not found at "${abs}"`, "NOT_FOUND");
  }
  return abs;
};

const readSpeakersFile = (ctx) => {
  const empty = { overrides: Object.create(null), speakers: Object.create(null), renames: [] };
  if (!ctx?.projectDir) return empty;
  const p = assertInsideDir(ctx.projectDir, ".studio/speakers.json", "Speakers config");
  if (!existsSync(p)) return empty;
  try {
    const parsed = JSON.parse(stripBom(readFileSync(p, "utf8")));
    assertSafeInput(parsed, new Set(), ".studio/speakers.json");
    if (!isPlainObject(parsed)) return empty;
    const overrides = Object.create(null);
    if (isPlainObject(parsed.overrides)) {
      for (const [k, v] of Object.entries(parsed.overrides)) {
        if (!FORBIDDEN_KEYS.has(k)) overrides[k] = v;
      }
    }
    const speakers = Object.create(null);
    if (isPlainObject(parsed.speakers)) {
      for (const [k, v] of Object.entries(parsed.speakers)) {
        if (!FORBIDDEN_KEYS.has(k) && k !== "." && k !== "..") speakers[k] = v;
      }
    }
    return {
      overrides,
      speakers,
      renames: Array.isArray(parsed.renames) ? parsed.renames : [],
    };
  } catch {
    return empty;
  }
};

const nativeLines = (ctx, raw) => {
  const { overrides } = readSpeakersFile(ctx);
  const rows = Array.isArray(raw.lines) && raw.lines.length ? raw.lines : [{ words: raw.words }];
  let index = 0;
  return rows.map((row, lineIndex) => {
    const lineSpeaker = row?.speaker ?? row?.speakerId ?? null;
    const words = (Array.isArray(row?.words) ? row.words : []).flatMap((w) => {
      if (!w || typeof w.w !== "string" || !Number.isFinite(w.s) || !Number.isFinite(w.e)) return [];
      const speaker =
        (Object.hasOwn(overrides, String(index)) ? overrides[String(index)] : undefined) ??
        w.speaker ??
        w.speakerId ??
        lineSpeaker ??
        "narrator";
      return [{ w: w.w, s: w.s, e: Math.max(w.s, w.e), speaker, index: index++, lineIndex }];
    });
    return {
      text: row?.text ?? words.map((w) => w.w).join(" "),
      speaker: lineSpeaker ?? words[0]?.speaker ?? "narrator",
      s: words[0]?.s ?? row?.s ?? 0,
      e: words.at(-1)?.e ?? row?.e ?? 0,
      words,
    };
  });
};

const heardWords = async (ctx, clocks, native, { audio, timing } = {}) => {
  const { buildVoiceCues } = await import("../../../../scripts/voice/cues.ts");
  const heardLines = buildVoiceCues(ctx?.projectDir ?? process.cwd(), undefined, {
    audio: audio ?? (await readDocSafe(ctx, "sound")).data,
    timing: timing ?? clocks.timing,
    lines: native,
    keepSlivers: true,
  }).lines;
  return heardLines
    .flatMap((l) => l.words)
    .map(({ index, s, e, sliver, sounding, native }) => ({ index, s, e, sliver, sounding, native }))
    .sort((a, b) => a.s - b.s);
};

const spanOfRun = (first, last) => ({
  voice: { s: first.voice.s, e: last.voice.e },
  scene: { s: first.scene.s, e: last.scene.e },
  heard: { s: first.heard.s, e: last.heard.e },
});

const loadAlignedWords = async (ctx, clocks, voiceMapPath, { optional = false } = {}) => {
  const vmPath = resolveVoiceMapFile(ctx, voiceMapPath, { mustExist: !optional });
  if (!existsSync(vmPath)) {
    return { vmPath, raw: null, native: [], all: [], words: [], lines: [], total: 0 };
  }
  const raw = JSON.parse(stripBom(readFileSync(vmPath, "utf8")));
  const native = nativeLines(ctx, raw);
  const source = native.flatMap((l) => l.words);
  const { pictureClock } = clocks;
  const all = (await heardWords(ctx, clocks, native)).map(({ index, s, e, sliver, sounding, native: kept }) => {
    const w = source[index];
    const from = round6(pictureClock.sourceAt(s));
    return {
      index,
      sliver,
      sounding,
      native: kept,
      lineIndex: w.lineIndex,
      w: w.w,
      norm: normalizeToken(w.w),
      speaker: w.speaker,
      voice: { s: round6(w.s), e: round6(w.e) },
      scene: { s: from, e: round6(Math.max(from, pictureClock.sourceAt(e, "before"))) },
      heard: { s: round6(s), e: round6(e) },
    };
  });
  const words = all.filter((w) => !w.sliver);
  const lines = native.flatMap((line, lineIndex) => {
    const own = words.filter((w) => w.lineIndex === lineIndex).sort((a, b) => a.index - b.index);
    if (!own.length) return [];
    const span = (clock) => ({
      s: Math.min(...own.map((w) => w[clock].s)),
      e: Math.max(...own.map((w) => w[clock].e)),
    });
    return [
      {
        lineIndex,
        text: own.length < line.words.length ? own.map((w) => w.w).join(" ") : line.text,
        speaker: line.speaker,
        voice: span("voice"),
        scene: span("scene"),
        heard: span("heard"),
        wordIndices: own.map((w) => w.index),
      },
    ];
  });
  return { vmPath, raw, native, all, words, lines, total: source.length };
};

const detectPauses = (words, minPause, speaker) => {
  const pauses = [];
  for (let i = 0; i < words.length - 1; i++) {
    const prev = words[i];
    const next = words[i + 1];
    if (speaker && (prev.speaker !== speaker || next.speaker !== speaker)) continue;
    const duration = round6(next.heard.s - prev.heard.e);
    if (duration >= minPause - 1e-9) {
      pauses.push({
        afterWordIndex: prev.index,
        beforeWordIndex: next.index,
        duration,
        voice: { from: prev.voice.e, to: next.voice.s },
        scene: { from: prev.scene.e, to: next.scene.s },
        heard: { from: prev.heard.e, to: next.heard.s },
      });
    }
  }
  return pauses;
};

const matchFillers = (words, fillerList, speakerFilter = null) => {
  const phrases = (fillerList?.length ? fillerList : DEFAULT_FILLERS)
    .map((f) => tokenizeText(f))
    .filter((toks) => toks.length > 0)
    .sort((a, b) => b.length - a.length);

  const matches = [];
  for (let i = 0; i < words.length; i++) {
    if (speakerFilter && words[i].speaker !== speakerFilter) continue;
    let matched = null;
    for (const toks of phrases) {
      if (i + toks.length > words.length) continue;
      let ok = true;
      for (let j = 0; j < toks.length; j++) {
        if (words[i + j].norm !== toks[j]) {
          ok = false;
          break;
        }
        if (speakerFilter && words[i + j].speaker !== speakerFilter) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matched = { startIdx: i, endIdx: i + toks.length - 1, filler: toks.join(" ") };
        break;
      }
    }
    if (matched) {
      matches.push(matched);
      i = matched.endIdx;
    }
  }
  return matches;
};

const indicesOf = (words, from, to) => words.slice(from, to + 1).map((w) => w.index);

const pictureSpan = (clocks, from, to) => ({
  from: round6(clocks.pictureClock.sourceAt(from)),
  to: round6(clocks.pictureClock.sourceAt(to, "before")),
});

const wordRunSpan = (clocks, { words, all }, startPos, endPos, margin, fps) => {
  const run = words.slice(startPos, endPos + 1);
  const asked = new Set(run.map((w) => w.index));
  const first = run[0].heard;
  const last = run.at(-1).heard;
  const others = all.filter((w) => !run.includes(w) && !(w.sliver && asked.has(w.index)));
  const safeMin = Math.max(0, ...others.filter((w) => w.heard.s <= first.s).map((w) => w.heard.e));
  const safeMax = Math.min(Infinity, ...others.filter((w) => w.heard.s >= last.s).map((w) => w.heard.s));
  const from = Math.max(safeMin, Math.floor((first.s - margin) * fps + 1e-9) / fps);
  const to = Math.min(safeMax, Math.ceil((last.e + margin) * fps - 1e-9) / fps);
  return pictureSpan(clocks, from, to);
};

const heardRuns = (words, wanted) => {
  const runs = [];
  words.forEach((w, pos) => {
    if (!wanted.has(w.index)) return;
    const last = runs.at(-1);
    if (last && pos === last.endPos + 1) last.endPos = pos;
    else runs.push({ startPos: pos, endPos: pos });
  });
  return runs;
};

const defaultLaneList = async (ctx) => {
  const conf = ctx?.projectDir ? readPackageConfig(ctx.projectDir) : {};
  const keyDocs = Object.keys(conf.keyFiles ?? {}).map((_, i) => `keys/${i}`);
  const candidates = ["cam", "shots", "text", "sound", "lights", "adjustment", "openfilm", "markers", ...keyDocs];
  const existing = [];
  for (const name of candidates) {
    const got = await ctx.read(name).catch(() => null);
    if (got?.exists) existing.push(name);
  }
  return existing;
};

const resolveLanes = async (lanesParam, linked, ctx) => {
  const projectDir = ctx?.projectDir ?? process.cwd();
  const conf = readPackageConfig(projectDir);
  const keyDocs = Object.keys(conf.keyFiles ?? {}).map((_, i) => `keys/${i}`);
  if (lanesParam === undefined) {
    if (linked === false) return ["cam", "shots"];
    return defaultLaneList(ctx);
  }
  const rawList = Array.isArray(lanesParam) ? lanesParam : [lanesParam];
  if (rawList.includes("all")) return defaultLaneList(ctx);
  const out = new Set();
  for (const entry of rawList) {
    if (entry === "keys/*") {
      for (const kd of keyDocs) out.add(kd);
    } else {
      out.add(resolveDocName(entry, projectDir));
    }
  }
  return [...out];
};

const mutateTimedTreeShift = (value, at, delta) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      let shifted = 0;
      const next = value.map((k) => {
        if (k.t < at - 1e-9 || delta === 0) return k;
        const nt = round6(k.t + delta);
        if (nt < 0) throw new OpError(`Ripple shift moves key at t=${k.t} to negative time ${nt}`, "NEGATIVE_TIME");
        shifted++;
        return { ...k, t: nt };
      });
      return { data: next, shifted };
    }
    let total = 0;
    const next = value.map((v) => {
      const res = mutateTimedTreeShift(v, at, delta);
      total += res.shifted;
      return res.data;
    });
    return { data: next, shifted: total };
  }
  if (isPlainObject(value)) {
    let total = 0;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const res = mutateTimedTreeShift(v, at, delta);
      total += res.shifted;
      out[k] = res.data;
    }
    return { data: out, shifted: total };
  }
  return { data: value, shifted: 0 };
};

const mutateTimedTreeLift = (value, from, to) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      const kept = value.filter((k) => k.t <= from + 1e-9 || k.t >= to - 1e-9);
      return { data: kept, removed: value.length - kept.length };
    }
    let total = 0;
    const next = value.map((v) => {
      const res = mutateTimedTreeLift(v, from, to);
      total += res.removed;
      return res.data;
    });
    return { data: next, removed: total };
  }
  if (isPlainObject(value)) {
    let total = 0;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const res = mutateTimedTreeLift(v, from, to);
      total += res.removed;
      out[k] = res.data;
    }
    return { data: out, removed: total };
  }
  return { data: value, removed: 0 };
};

const liftSpanItems = (items, from, to, { adjustAudioStart = false } = {}) => {
  let changed = 0;
  const out = [];
  for (const it of items) {
    if (it.to <= from + 1e-9 || it.from >= to - 1e-9) {
      out.push(it);
      continue;
    }
    changed++;
    if (it.from >= from - 1e-9 && it.to <= to + 1e-9) continue;
    if (it.from < from - 1e-9 && it.to > to + 1e-9) {
      const left = { ...structuredClone(it), to: round6(from) };
      const right = {
        ...structuredClone(it),
        ...(it.id !== undefined ? { id: randomUUID() } : {}),
        from: round6(to),
      };
      if (adjustAudioStart) right.start = round6((it.start ?? 0) + (to - it.from));
      out.push(left, right);
      continue;
    }
    if (it.from < from - 1e-9 && it.to > from + 1e-9) {
      out.push({ ...it, to: round6(from) });
      continue;
    }
    const nextItem = { ...it, from: round6(to) };
    if (adjustAudioStart) nextItem.start = round6((it.start ?? 0) + (to - it.from));
    out.push(nextItem);
  }
  return { items: out, changed };
};

const liftNarration = (clip, { from, to }, fileSeconds) => {
  const length = narrationClipLength(clip, fileSeconds);
  const end = clip.at + length;
  if (end <= from + 1e-9 || clip.at >= to - 1e-9) return [clip];
  const piece = (a, b) => {
    const part = structuredClone(clip);
    trimSource(part, a - clip.at, b - clip.at, length, fileSeconds, false);
    part.at = round6(a);
    part.length = round6(b - a);
    return part;
  };
  const out = [];
  if (clip.at < from - 1e-9) {
    const head = piece(clip.at, from);
    delete head.fadeOut;
    out.push(head);
  }
  if (end > to + 1e-9) {
    const tail = piece(to, end);
    delete tail.fadeIn;
    if (out.length && tail.id !== undefined) tail.id = randomUUID();
    out.push(tail);
  }
  return out;
};

const isNarration = (doc, clip) => Boolean(doc.narration) && clip.name === doc.narration;

const applyLiftToDoc = (docName, data, spanOf, narrationSeconds) => {
  const { from, to } = spanOf(LANE_KINDS[docName]);
  if (docName === "cam") {
    const rows = sortCamKeys(Array.isArray(data) ? data : []);
    const kept = rows.filter((k) => k.t <= from + 1e-9 || k.t >= to - 1e-9);
    if (!kept.length && rows.length) kept.push(rows[0]);
    const keptIds = new Set(kept.map((k) => k.id).filter(Boolean));
    const cleaned = kept.map((k) => {
      if (typeof k.tailId === "string" && !keptIds.has(k.tailId)) {
        const copy = { ...k };
        delete copy.tailId;
        delete copy.keepTailOnMerge;
        return copy;
      }
      return k;
    });
    return { data: cleaned, modified: cleaned.length !== rows.length };
  }
  if (docName === "shots") {
    const rows = sortShots(Array.isArray(data) ? data : []);
    const kept = rows.filter((s, i) => i === 0 || s.t < from - 1e-9 || s.t >= to - 1e-9);
    return { data: kept, modified: kept.length !== rows.length };
  }
  if (docName === "lights") {
    const keys = Array.isArray(data) ? data : (data.keys ?? []);
    const kept = keys.filter((k) => k.t <= from + 1e-9 || k.t >= to - 1e-9);
    return {
      data: Array.isArray(data) ? kept : { ...data, keys: kept },
      modified: kept.length !== keys.length,
    };
  }
  if (docName === "text" || docName === "adjustment" || docName === "openfilm") {
    const res = liftSpanItems(data.items ?? [], from, to);
    return { data: { ...data, items: res.items }, modified: res.changed > 0 };
  }
  if (docName === "sound") {
    const bed = spanOf("audio");
    const shot = spanOf("sfx");
    const voice = spanOf("voice");
    const bedRes = liftSpanItems(data.beds ?? [], bed.from, bed.to, { adjustAudioStart: true });
    let touched = false;
    const sfx = (data.sfx ?? []).flatMap((s) => {
      if (isNarration(data, s)) {
        const kept = liftNarration(s, voice, narrationSeconds);
        if (kept[0] !== s || kept.length !== 1) touched = true;
        return kept;
      }
      if (s.at < shot.from - 1e-9 || s.at >= shot.to - 1e-9) return [s];
      touched = true;
      return [];
    });
    return {
      data: { ...data, beds: bedRes.items, sfx },
      modified: bedRes.changed > 0 || touched,
    };
  }
  if (docName === "markers") {
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
    const kept = items.filter((m) => {
      const mf = m.from ?? m.t ?? 0;
      const mt = m.to ?? (m.duration !== undefined ? mf + m.duration : undefined);
      if (mt === undefined) return mf < from - 1e-9 || mf >= to - 1e-9;
      return mt <= from + 1e-9 || mf >= to - 1e-9;
    });
    return {
      data: Array.isArray(data) ? kept : { ...data, items: kept },
      modified: kept.length !== items.length,
    };
  }
  if (docName.startsWith("keys/")) {
    const res = mutateTimedTreeLift(data, from, to);
    return { data: res.data, modified: res.removed > 0 };
  }
  return { data, modified: false };
};

const applyRippleToDoc = (docName, data, spanOf) => {
  const rippleOf = (kind) => {
    const span = spanOf(kind);
    return { at: span.to, delta: -(span.to - span.from) };
  };
  const { at, delta } = rippleOf(LANE_KINDS[docName]);
  if (docName === "cam") {
    const rows = sortCamKeys(Array.isArray(data) ? data : []);
    let shifted = 0;
    const next = rows.map((k) => {
      if (k.t < at - 1e-9) return k;
      const nt = round6(k.t + delta);
      if (nt < 0) throw new OpError(`Ripple shift moves cam key ${k.t} below 0`, "NEGATIVE_TIME");
      shifted++;
      return { ...k, t: nt };
    });
    return { data: sortCamKeys(next), shifted };
  }
  if (docName === "shots") {
    const rows = sortShots(Array.isArray(data) ? data : []);
    let shifted = 0;
    const next = rows.map((s, i) => {
      const nextHits = Array.isArray(s.hits)
        ? s.hits.map((h) => (h.t >= at - 1e-9 ? { ...h, t: Math.max(0, round6(h.t + delta)) } : h))
        : undefined;
      if (i > 0 && s.t >= at - 1e-9) {
        const nt = round6(s.t + delta);
        if (nt <= 0) throw new OpError(`Ripple shift collapses shot[${i}] to ${nt}`, "NEGATIVE_TIME");
        shifted++;
        return { ...s, t: nt, ...(nextHits ? { hits: nextHits } : {}) };
      }
      return nextHits ? { ...s, hits: nextHits } : s;
    });
    return { data: sortShots(next), shifted };
  }
  if (docName === "lights") {
    const keys = Array.isArray(data) ? data : (data.keys ?? []);
    let shifted = 0;
    const nextKeys = keys.map((k) => {
      if (k.t < at - 1e-9) return k;
      const nt = round6(k.t + delta);
      if (nt < 0) throw new OpError(`Ripple shift moves light key ${k.t} below 0`, "NEGATIVE_TIME");
      shifted++;
      return { ...k, t: nt };
    });
    return { data: Array.isArray(data) ? nextKeys : { ...data, keys: nextKeys }, shifted };
  }
  if (docName === "text" || docName === "adjustment" || docName === "openfilm") {
    let shifted = 0;
    const nextItems = (data.items ?? []).map((it) => {
      if (it.from >= at - 1e-9) {
        const nf = round6(it.from + delta);
        const nt = round6(it.to + delta);
        if (nf < 0 || nt <= nf) throw new OpError(`Ripple shift produces invalid span [${nf}, ${nt}]`, "NEGATIVE_TIME");
        shifted++;
        return { ...it, from: nf, to: nt };
      }
      if (it.to > at + 1e-9) {
        const nt = round6(it.to + delta);
        if (nt <= it.from) throw new OpError(`Ripple shift collapses span [${it.from}, ${nt}]`, "NEGATIVE_TIME");
        shifted++;
        return { ...it, to: nt };
      }
      return it;
    });
    return { data: { ...data, items: nextItems }, shifted };
  }
  if (docName === "markers") {
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
    let shifted = 0;
    const nextItems = items.map((m) => {
      const mFrom = m.from ?? m.t ?? 0;
      const mTo = m.to ?? (m.duration !== undefined ? mFrom + m.duration : undefined);
      if (mFrom >= at - 1e-9) {
        const nf = round6(mFrom + delta);
        if (nf < 0) throw new OpError("Marker shift below 0", "NEGATIVE_TIME");
        shifted++;
        if (m.from !== undefined) {
          return { ...m, from: nf, ...(m.to !== undefined ? { to: round6(m.to + delta) } : {}) };
        }
        return { ...m, t: nf };
      }
      if (mTo !== undefined && mTo > at + 1e-9) {
        shifted++;
        if (m.to !== undefined) return { ...m, to: Math.max(mFrom + MIN_SEG, round6(m.to + delta)) };
        return { ...m, duration: Math.max(MIN_SEG, round6(m.duration + delta)) };
      }
      return m;
    });
    return { data: Array.isArray(data) ? nextItems : { ...data, items: nextItems }, shifted };
  }
  if (docName === "sound") {
    let shifted = 0;
    const beds = (data.beds ?? []).map((b) => {
      const { at, delta } = rippleOf("audio");
      if (b.from >= at - 1e-9) {
        const nf = round6(b.from + delta);
        const nt = round6(b.to + delta);
        if (nf < 0 || nt <= nf) throw new OpError("Bed ripple below 0", "NEGATIVE_TIME");
        shifted++;
        return { ...b, from: nf, to: nt };
      }
      if (b.to > at + 1e-9) {
        const nt = round6(b.to + delta);
        if (nt <= b.from) throw new OpError("Bed ripple collapsed", "NEGATIVE_TIME");
        shifted++;
        return { ...b, to: nt };
      }
      return b;
    });
    const sfx = (data.sfx ?? []).map((s) => {
      const { at, delta } = rippleOf(isNarration(data, s) ? "voice" : "sfx");
      if (s.at < at - 1e-9) return s;
      const na = round6(s.at + delta);
      if (na < 0) throw new OpError("SFX ripple below 0", "NEGATIVE_TIME");
      shifted++;
      return { ...s, at: na };
    });
    return { data: { ...data, beds, sfx }, shifted };
  }
  if (docName.startsWith("keys/")) {
    return mutateTimedTreeShift(data, at, delta);
  }
  return { data, shifted: 0 };
};

const layerSpans = (clocks, span) => {
  const { timing, pictureClock } = clocks;
  return (kind) => {
    if (!kind || !(timing.layerKinds?.[kind] ?? timing.layers)) return span;
    const clock = compileLayerTiming(timing, pictureClock.sourceDuration, kind);
    const from = round6(clock.sourceAt(pictureClock.outputAt(span.from)));
    return { from, to: round6(clock.sourceAt(pictureClock.outputAt(span.to, "before"), "before")) };
  };
};

const planSpans = async (ctx, clocks, rawSpans, { mode, lanesParam, linked }) => {
  const merged = joinRanges(rawSpans.map((s) => ({ from: round6(s.from), to: round6(s.to) }))).filter(
    (s) => s.to > s.from + 1e-6,
  );
  const cuts = [...merged].sort((a, b) => b.from - a.from);
  const totalRemovedSec = round3(cuts.reduce((acc, s) => acc + (s.to - s.from), 0));
  const plan = { cuts, totalRemovedSec, mode, lanes: [], writes: [] };
  if (cuts.length === 0) return plan;

  if (mode === "timingCut") {
    const got = await readDocSafe(ctx, "timing");
    const timing = structuredClone(got.data ?? {});
    const before = timingPlan(timing);
    timing.cuts = joinRanges([...(timing.cuts ?? []), ...cuts]);
    const after = timingPlan(timing);
    if (timing.layerKinds || timing.layers) {
      recordLinkage(timing, before, after, true, SPEECH_CUT_LINKAGE);
    }
    validateDocSchema("timing", timing, ctx?.projectDir ?? process.cwd());
    return { ...plan, lanes: ["timing"], writes: [{ name: "timing", version: got.version, data: timing }] };
  }

  plan.lanes = await resolveLanes(lanesParam, linked, ctx);
  const spans = cuts.map((span) => layerSpans(clocks, span));
  for (const lane of plan.lanes) {
    const got = await ctx.read(lane).catch(() => null);
    if (!got?.exists) continue;
    let data = structuredClone(got.data);
    const narrationSeconds =
      lane === "sound" && data.narration
        ? (probeClipDuration(ctx?.projectDir ?? process.cwd(), data.narration) ?? 0)
        : 0;
    let touched = false;
    for (const spanOf of spans) {
      const lifted = applyLiftToDoc(lane, data, spanOf, narrationSeconds);
      data = lifted.data;
      if (lifted.modified) touched = true;
      if (mode === "extract") {
        const rippled = applyRippleToDoc(lane, data, spanOf);
        data = rippled.data;
        if (rippled.shifted > 0) touched = true;
      }
    }
    if (touched) {
      validateDocSchema(lane, data, ctx?.projectDir ?? process.cwd());
      plan.writes.push({ name: lane, version: got.version, data });
    }
  }
  return plan;
};

const quoted = (words) => `"${words.map((w) => w.w).join(" ")}"`;

const cannotReachSpeech = async (ctx, { cuts, mode, lanes }) => {
  if (!cuts.length || mode === "timingCut") return false;
  if (!lanes.includes("sound")) return true;
  const { data } = await readDocSafe(ctx, "sound");
  return !(data?.sfx ?? []).some((s) => isNarration(data, s));
};

const tally = (words) => words.reduce((n, w) => n.set(w.index, (n.get(w.index) ?? 0) + 1), new Map());

const totalOf = (words, key) =>
  words.reduce((n, w) => n.set(w.index, (n.get(w.index) ?? 0) + w[key]), new Map());

const compareHeard = async (ctx, clocks, aligned, writes, asked) => {
  const staged = Object.fromEntries(writes.map((w) => [w.name, w.data]));
  const after = await heardWords(ctx, clocks, aligned.native, {
    audio: staged.sound,
    timing: staged.timing,
  });
  const whole = after.filter((w) => !w.sliver);
  const still = tally(whole);
  const removed = aligned.words.filter((w) => {
    const left = still.get(w.index) ?? 0;
    still.set(w.index, left - 1);
    return left <= 0;
  });
  if (!asked) return { removed, stays: [], also: [], cut: [], faster: [], slower: [] };
  const sounding = new Set(after.map((w) => w.index));
  const changed = (key, sign) => {
    const before = totalOf(aligned.words, key);
    const now = totalOf(whole, key);
    return (w) => now.has(w.index) && sign * (now.get(w.index) - before.get(w.index)) > MAX_TRIM_SEC + 1e-9;
  };
  const shorter = changed("sounding", -1);
  const longer = changed("sounding", 1);
  const trimmed = changed("native", -1);
  const gained = changed("native", 1);
  const kept = aligned.words.filter((w) => !asked.has(w.index));
  const short = kept.filter(shorter);
  return {
    removed,
    stays: aligned.words.filter((w) => asked.has(w.index) && !removed.includes(w)),
    also: [...removed, ...aligned.all.filter((w) => w.sliver && !sounding.has(w.index))].filter(
      (w) => !asked.has(w.index),
    ),
    cut: short.filter(trimmed),
    faster: short.filter((w) => !trimmed(w)),
    slower: kept.filter((w) => longer(w) && !gained(w)),
  };
};

const retimed = ({ faster, slower }) => faster.length + slower.length > 0;

const isExact = (heard) => !(heard.stays.length || heard.also.length || heard.cut.length || retimed(heard));

const wayOut = async (ctx, clocks, aligned, asked, { spans, mode, planAs }, heard) => {
  const outcome = async (cuts, as) => {
    const planned = await planAs(cuts, as);
    return compareHeard(ctx, clocks, aligned, planned.writes, asked);
  };
  if (retimed(heard) && mode !== "timingCut" && isExact(await outcome(spans, "timingCut")))
    return "mode=timingCut cuts the picture with the words, so none moves under the stretch";
  if (!asked.size)
    return retimed(heard)
      ? "Raise minPause (timing inspect shows the stretch)"
      : "Raise minPause, or remove one pause at a time with from= to= (voice search kind=pause)";
  const times = heardRuns(aligned.words, asked)
    .map(({ startPos, endPos }) => ({
      from: round3(aligned.words[startPos].scene.s),
      to: round3(aligned.words[endPos].scene.e),
    }))
    .filter(({ from, to }) => to > from);
  if (times.length) {
    const forced = await outcome(times, mode);
    if (!forced.stays.length && !retimed(forced))
      return `To remove that time whatever is said there, give ${times.map((t) => `from=${t.from} to=${t.to}`).join(" or ")} in place of the words`;
  }
  return "No from= to= does this cleanly either (timing inspect)";
};

const removedBy = async (ctx, clocks, aligned, { writes, ...plan }, asked, retry) => {
  if (!aligned.raw || (await cannotReachSpeech(ctx, plan))) return "";
  const heard = await compareHeard(ctx, clocks, aligned, writes, asked);
  if (!isExact(heard)) {
    const { stays, also, cut, faster, slower } = heard;
    const wrong = [
      stays.length && `${quoted(stays)} would still be heard`,
      also.length && `${quoted(also)} would go too`,
      cut.length && `${quoted(cut)} would be cut short`,
      faster.length && `${quoted(faster)} would play faster`,
      slower.length && `${quoted(slower)} would play slower`,
    ].filter(Boolean);
    const why = [
      (stays.length || also.length || cut.length) &&
        "A Freeze or hold, or words spoken over each other, sit there",
      retimed(heard) && "A Speed stretch stays where it is while the words move under it",
    ].filter(Boolean);
    throw new OpError(
      `This cannot remove exactly the asked words: ${wrong.join(" and ")}. ${why.join(". ")}; nothing was written. ${await wayOut(ctx, clocks, aligned, asked, retry, heard)}`,
      "CUT_MISMATCH",
    );
  }
  return heard.removed.map((w) => w.w).join(" ");
};

const voiceStillPlays = async (ctx, aligned, plan) => {
  if (plan.mode === "timingCut" || !(await cannotReachSpeech(ctx, plan))) return [];
  const spoken = aligned.words.some((w) => plan.cuts.some((c) => w.scene.e > c.from && w.scene.s < c.to));
  if (!spoken) return [];
  return [
    plan.lanes.includes("sound")
      ? "The voice still plays: it is not on narration bricks in audio.json, so only the other lanes change"
      : "The voice still plays: the lanes leave out sound",
  ];
};

const staleCaptions = async (ctx, clocks, { cuts, mode, lanes }) => {
  if (!cuts.length) return [];
  const { data } = await readDocSafe(ctx, "text");
  const spans = cuts.map((c) => layerSpans(clocks, c)("text"));
  const cleared = mode === "timingCut" || lanes.includes("text");
  const rows = (data?.items ?? []).filter((row) =>
    spans.some(
      (c) =>
        row.from < c.to - MAX_TRIM_SEC &&
        row.to > c.from + MAX_TRIM_SEC &&
        !(cleared && row.from > c.from - 1e-3 && row.to < c.to + 1e-3),
    ),
  );
  if (!rows.length) return [];
  const named = rows.map((row) => `${row.id ?? `at ${round3(row.from)}`} ${JSON.stringify(row.text ?? "")}`);
  const tracks = [...new Set(rows.map((row) => row.track ?? 0))];
  return [
    `Caption rows over the removed time may still show the cut words: ${named.join(", ")}. ${tracks.map((t) => `film text fromVoice${t ? ` track=${t}` : ""}`).join(", ")} rebuilds them, replacing the whole track`,
  ];
};

const bedJoins = async (ctx, clocks, { cuts, mode, lanes, writes }) => {
  if (mode === "lift" || (mode === "extract" && !lanes.includes("sound"))) return [];
  const { data } = await readDocSafe(ctx, "sound");
  const timing = writes.find((w) => w.name === "timing")?.data ?? clocks.timing;
  const after = compileLayerTiming(timing, clocks.pictureClock.sourceDuration, "audio");
  const spans = cuts.map((c) => layerSpans(clocks, c)("audio")).sort((a, b) => a.from - b.from);
  let rippled = 0;
  return spans.flatMap((span) => {
    const heard = round3(after.outputAt(span.from - rippled));
    if (mode === "extract") rippled += span.to - span.from;
    const crossing = (data?.beds ?? []).filter(
      (b) => !b.muted && b.from < span.from - 1e-3 && b.to > span.to + 1e-3,
    );
    return [...new Set(crossing.map((b) => b.name))].map((bed) => ({ bed, heard }));
  });
};

const applySpans = async (ctx, clocks, spans, { aligned, asked, params, mode }) => {
  const planAs = (cuts, as) =>
    planSpans(ctx, clocks, cuts, { mode: as, lanesParam: params.lanes, linked: params.linked ?? true });
  const planned = await planAs(spans, mode);
  const removedText = await removedBy(ctx, clocks, aligned, planned, asked, { spans, mode, planAs });
  const warnings = await voiceStillPlays(ctx, aligned, planned);
  if (!warnings.length && (!asked || asked.size)) {
    warnings.push(...(await staleCaptions(ctx, clocks, planned)));
  }
  const joins = await bedJoins(ctx, clocks, planned);
  const { writes, ...plan } = planned;
  const skipStage = Boolean(params.dryRun && !ctx?.dryRun);
  if (!skipStage) for (const w of writes) await ctx.write(w.name, w.version, w.data);
  return {
    warnings,
    result: {
      ...plan,
      changed: skipStage ? [] : writes.map((w) => w.name),
      removedText,
      joins,
      dryRun: isDryRunCtx(params, ctx),
    },
  };
};

const wantedWords = (indices, total) => {
  const wanted = new Set(indices.map((n) => Math.trunc(n)));
  for (const idx of wanted) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= total) {
      throw new OpError(`Word index ${idx} out of bounds (0..${Math.max(0, total - 1)})`, "NOT_FOUND");
    }
  }
  return wanted;
};

const readNarrationScript = (ctx, narrationPath, aligned) => {
  const projectDir = ctx?.projectDir ?? process.cwd();
  const rel = narrationPath || "src/narration.txt";
  const abs = assertInsideDir(projectDir, rel, "Narration script");
  if (existsSync(abs)) {
    const raw = stripBom(readFileSync(abs, "utf8"));
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const paragraphs = raw
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    return { source: "narration.txt", path: abs, lines, paragraphs };
  }
  const edit = readEditConfig(projectDir);
  const takes = Array.isArray(edit.voice?.takes)
    ? edit.voice.takes
    : Array.isArray(edit.takes)
      ? edit.takes
      : [];
  const takeLines = takes.map((t) => String(t?.text ?? "").trim()).filter(Boolean);
  if (takeLines.length > 0) {
    return { source: "edit.takes", path: join(projectDir, "src/edit.json"), lines: takeLines, paragraphs: takeLines };
  }
  const vmLines = aligned.lines.map((l) => l.text.trim()).filter(Boolean);
  return { source: "voice_map.json", path: aligned.vmPath, lines: vmLines, paragraphs: vmLines };
};

const alignScriptLinesToVoice = (scriptLines, aligned) => {
  const words = aligned.words;
  const vmLines = aligned.lines;
  if (scriptLines.length > 0 && scriptLines.length === vmLines.length) {
    const exactMatch = scriptLines.every((sl, i) => {
      const a = tokenizeText(sl);
      const b = tokenizeText(vmLines[i].text);
      if (!a.length || !b.length) return false;
      const overlap = a.filter((t) => b.includes(t)).length;
      return overlap / Math.max(1, a.length) >= 0.4;
    });
    if (exactMatch) {
      return scriptLines.map((text, i) => ({
        lineIndex: i,
        text,
        covered: vmLines[i].wordIndices.length > 0,
        voice: vmLines[i].voice,
        scene: vmLines[i].scene,
        heard: vmLines[i].heard,
        wordIndices: vmLines[i].wordIndices,
      }));
    }
  }

  let cursor = 0;
  return scriptLines.map((text, lineIndex) => {
    const toks = tokenizeText(text);
    if (!toks.length || cursor >= words.length) {
      return { lineIndex, text, covered: false, voice: null, scene: null, heard: null, wordIndices: [] };
    }
    let startAt = -1;
    for (let i = cursor; i < words.length; i++) {
      if (words[i].norm === toks[0]) {
        startAt = i;
        break;
      }
    }
    if (startAt < 0) {
      for (let i = cursor; i < words.length; i++) {
        if (toks.includes(words[i].norm)) {
          startAt = i;
          break;
        }
      }
    }
    if (startAt < 0) {
      return { lineIndex, text, covered: false, voice: null, scene: null, heard: null, wordIndices: [] };
    }
    let wi = startAt;
    let ti = 0;
    let next = startAt;
    const matched = [];
    while (wi < words.length && ti < toks.length) {
      if (words[wi].norm === toks[ti]) {
        matched.push(words[wi]);
        next = ++wi;
        ti++;
      } else {
        const lookWord = words.slice(wi + 1, wi + 4).findIndex((w) => w.norm === toks[ti]);
        if (lookWord >= 0) {
          wi += lookWord + 1;
        } else {
          ti++;
        }
      }
    }
    if (matched.length === 0 || matched.length / toks.length < 0.3) {
      return { lineIndex, text, covered: false, voice: null, scene: null, heard: null, wordIndices: [] };
    }
    cursor = next;
    const first = matched[0];
    const last = matched.at(-1);
    return {
      lineIndex,
      text,
      covered: true,
      voice: { s: first.voice.s, e: last.voice.e },
      scene: { s: first.scene.s, e: last.scene.e },
      heard: { s: first.heard.s, e: last.heard.e },
      wordIndices: matched.map((w) => w.index),
    };
  });
};

export const registerR2VoiceScriptCommands = (registry) => {
  registry.register({
    id: "voice.inspect",
    namespace: "voice",
    summary: "Inspect voice_map.json words, speakers, pauses, WPM, edit.json voice state, and mapped clocks",
    effect: "read",
    params: {
      voiceMapPath: { type: "string", required: false },
      minPause: { type: "number", default: 0.35 },
      speaker: { type: "string", required: false },
      from: { type: "time", required: false },
      to: { type: "time", required: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      if ((params.from !== undefined) !== (params.to !== undefined)) {
        throw new UsageError('voice.inspect requires both "from" and "to" when filtering a time span');
      }
      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const from =
        params.from !== undefined ? await resolveTimeSec(params.from, ctx, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await resolveTimeSec(params.to, ctx, params.clock) : Infinity;

      const filteredWords = aligned.words.filter((w) => {
        if (w.scene.e <= from + 1e-9 || w.scene.s >= to - 1e-9) return false;
        if (params.speaker && w.speaker !== params.speaker) return false;
        return true;
      });
      const pauses = detectPauses(aligned.all, params.minPause ?? 0.35, params.speaker).filter(
        (p) => p.scene.to > from + 1e-9 && p.scene.from < to - 1e-9,
      );

      const speakerStats = Object.create(null);
      for (const w of filteredWords) {
        if (!Object.hasOwn(speakerStats, w.speaker)) {
          speakerStats[w.speaker] = { wordCount: 0, spokenSec: 0 };
        }
        speakerStats[w.speaker].wordCount++;
        speakerStats[w.speaker].spokenSec += Math.max(0, w.heard.e - w.heard.s);
      }
      const spanSec =
        filteredWords.length > 0
          ? Math.max(0.001, filteredWords.at(-1).heard.e - filteredWords[0].heard.s)
          : 0;
      const wpm = spanSec > 0 ? Math.round((filteredWords.length / spanSec) * 60) : 0;

      const editVoice = clocks.edit?.voice ?? {};
      const editTakes = Array.isArray(editVoice.takes)
        ? editVoice.takes
        : Array.isArray(clocks.edit?.takes)
          ? clocks.edit.takes
          : [];

      return {
        changed: [],
        result: {
          voiceMapPath: aligned.vmPath,
          wordCount: filteredWords.length,
          lineCount: aligned.lines.length,
          pauseCount: pauses.length,
          wpm,
          speakers: Object.entries(speakerStats).map(([name, s]) => ({
            name,
            wordCount: s.wordCount,
            spokenSec: round3(s.spokenSec),
          })),
          editVoice: {
            takesCount: editTakes.length,
            linesCount: Array.isArray(editVoice.lines) ? editVoice.lines.length : 0,
            warpCount: Array.isArray(editVoice.warp) ? editVoice.warp.length : 0,
            lines: Array.isArray(editVoice.lines) ? editVoice.lines : [],
          },
          lines: aligned.lines,
          words: filteredWords.map(({ sliver: _sliver, sounding: _sounding, native: _native, ...w }) => w),
          pauses,
        },
      };
    },
  });

  registry.register({
    id: "voice.search",
    namespace: "voice",
    summary: "Search aligned transcript for words, multi-word phrases, fillers, or pauses",
    effect: "read",
    params: {
      query: { type: "string", required: false },
      regex: { type: "string", required: false },
      speaker: { type: "string", required: false },
      kind: { type: "string", enum: ["word", "phrase", "pause", "filler"], default: "word" },
      minPause: { type: "number", default: 0.35 },
      fillers: { type: "array", required: false },
      voiceMapPath: { type: "string", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const kind = params.kind ?? "word";

      if (kind === "pause") {
        const pauses = detectPauses(aligned.all, params.minPause ?? 0.35, params.speaker);
        return {
          changed: [],
          result: {
            kind,
            count: pauses.length,
            matches: pauses,
          },
        };
      }

      if (kind === "filler") {
        const fillerHits = matchFillers(aligned.words, params.fillers, params.speaker);
        const matches = fillerHits.map((m) => {
          const first = aligned.words[m.startIdx];
          const last = aligned.words[m.endIdx];
          return {
            wordIndices: indicesOf(aligned.words, m.startIdx, m.endIdx),
            text: aligned.words
              .slice(m.startIdx, m.endIdx + 1)
              .map((w) => w.w)
              .join(" "),
            filler: m.filler,
            speaker: first.speaker,
            ...spanOfRun(first, last),
            duration: round3(last.scene.e - first.scene.s),
          };
        });
        return { changed: [], result: { kind, count: matches.length, matches } };
      }

      const re = params.regex ? compileRegexSafe(params.regex) : null;
      const query = typeof params.query === "string" ? params.query.trim() : "";
      if (!re && !query) {
        throw new UsageError(`voice.search kind="${kind}" requires "query" or "regex"`);
      }

      if (kind === "word") {
        const normQuery = normalizeToken(query);
        const matches = aligned.words
          .filter((w) => {
            if (params.speaker && w.speaker !== params.speaker) return false;
            if (re) return re.test(w.w);
            return w.norm === normQuery || w.w.toLowerCase().includes(query.toLowerCase());
          })
          .map((w) => ({
            wordIndices: [w.index],
            text: w.w,
            speaker: w.speaker,
            voice: w.voice,
            scene: w.scene,
            heard: w.heard,
            duration: round3(w.scene.e - w.scene.s),
          }));
        return { changed: [], result: { kind, count: matches.length, matches } };
      }

      const queryToks = tokenizeText(query);
      const matches = [];
      if (re) {
        for (const line of aligned.lines) {
          if (params.speaker && line.speaker !== params.speaker) continue;
          if (re.test(line.text)) {
            matches.push({
              wordIndices: line.wordIndices,
              text: line.text,
              speaker: line.speaker,
              voice: line.voice,
              scene: line.scene,
              heard: line.heard,
              duration: round3(line.scene.e - line.scene.s),
            });
          }
        }
      } else if (queryToks.length > 0) {
        for (let i = 0; i + queryToks.length <= aligned.words.length; i++) {
          let ok = true;
          for (let j = 0; j < queryToks.length; j++) {
            const w = aligned.words[i + j];
            if ((params.speaker && w.speaker !== params.speaker) || w.norm !== queryToks[j]) {
              ok = false;
              break;
            }
          }
          if (ok) {
            const first = aligned.words[i];
            const last = aligned.words[i + queryToks.length - 1];
            matches.push({
              wordIndices: indicesOf(aligned.words, i, i + queryToks.length - 1),
              text: aligned.words
                .slice(i, i + queryToks.length)
                .map((w) => w.w)
                .join(" "),
              speaker: first.speaker,
              ...spanOfRun(first, last),
              duration: round3(last.scene.e - first.scene.s),
            });
          }
        }
      }
      return { changed: [], result: { kind, count: matches.length, matches } };
    },
  });

  registry.register({
    id: "voice.removePauses",
    namespace: "voice",
    summary: "Detect long pauses in voice_map.json, snap inward to frame boundaries, and cut right-to-left",
    effect: "write",
    params: {
      minPause: { type: "number", default: 0.45 },
      margin: { type: "number", default: 0.05 },
      fps: { type: "number", default: 30 },
      mode: { type: "string", enum: ["timingCut", "extract", "lift"], default: "timingCut" },
      lanes: { type: ["array", "string"], required: false },
      linked: { type: "boolean", default: true },
      speaker: { type: "string", required: false },
      voiceMapPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const fps = params.fps ?? 30;
      const minPause = params.minPause ?? 0.45;
      const margin = params.margin ?? 0.05;
      if (fps <= 0) throw new UsageError("fps must be > 0");
      if (minPause <= 0) throw new UsageError("minPause must be > 0");
      if (margin < 0) throw new UsageError("margin must be >= 0");

      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const pauses = detectPauses(aligned.all, minPause, params.speaker);
      const spans = [];
      for (const p of pauses) {
        const from = Math.max(p.heard.from, Math.ceil((p.heard.from + margin) * fps - 1e-9) / fps);
        const to = Math.min(p.heard.to, Math.floor((p.heard.to - margin) * fps + 1e-9) / fps);
        if (to - from >= 1 / fps - 1e-9) spans.push(pictureSpan(clocks, from, to));
      }

      const { result: applied, warnings } = await applySpans(ctx, clocks, spans, {
        aligned,
        asked: new Set(),
        params,
        mode: params.mode ?? "timingCut",
      });

      return {
        changed: applied.changed,
        warnings,
        result: {
          detectedPauses: pauses.length,
          count: applied.cuts.length,
          ...applied,
        },
      };
    },
  });

  registry.register({
    id: "voice.removeFillers",
    namespace: "voice",
    summary: "Detect filler words/phrases, snap to frame grid without clipping adjacent words, and cut right-to-left",
    effect: "write",
    params: {
      fillers: { type: "array", default: DEFAULT_FILLERS },
      margin: { type: "number", default: 0.03 },
      fps: { type: "number", default: 30 },
      mode: { type: "string", enum: ["timingCut", "extract", "lift"], default: "timingCut" },
      lanes: { type: ["array", "string"], required: false },
      linked: { type: "boolean", default: true },
      speaker: { type: "string", required: false },
      voiceMapPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const fps = params.fps ?? 30;
      const margin = params.margin ?? 0.03;
      if (fps <= 0) throw new UsageError("fps must be > 0");
      if (margin < 0) throw new UsageError("margin must be >= 0");

      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const hits = matchFillers(aligned.words, params.fillers, params.speaker);
      const spans = hits.map((hit) =>
        wordRunSpan(clocks, aligned, hit.startIdx, hit.endIdx, margin, fps),
      );
      const { result: applied, warnings } = await applySpans(ctx, clocks, spans, {
        aligned,
        asked: new Set(hits.flatMap((h) => indicesOf(aligned.words, h.startIdx, h.endIdx))),
        params,
        mode: params.mode ?? "timingCut",
      });

      return {
        changed: applied.changed,
        warnings,
        result: {
          matchedFillers: hits.map((h) => ({
            filler: h.filler,
            wordIndices: indicesOf(aligned.words, h.startIdx, h.endIdx),
          })),
          count: applied.cuts.length,
          ...applied,
        },
      };
    },
  });

  const registerWordRangeEdit = (id, defaultMode, summary) => {
    registry.register({
      id,
      namespace: "voice",
      summary,
      effect: "write",
      params: {
        wordIndices: { type: "array", required: false },
        fromWord: { type: "number", required: false },
        toWord: { type: "number", required: false },
        from: { type: "time", required: false },
        to: { type: "time", required: false },
        fps: { type: "number", default: 30 },
        margin: { type: "number", default: 0 },
        clock: { type: "string", default: "scene" },
        mode: { type: "string", enum: ["timingCut", "extract", "lift"], required: false },
        lanes: { type: ["array", "string"], required: false },
        linked: { type: "boolean", default: true },
        voiceMapPath: { type: "string", required: false },
        dryRun: { type: "boolean", required: false },
      },
      async run(params, ctx) {
        assertSafeInput(params);
        if ((params.from !== undefined) !== (params.to !== undefined)) {
          throw new UsageError(`${id} requires both "from" and "to" when using time range`);
        }
        if ((params.fromWord !== undefined) !== (params.toWord !== undefined)) {
          throw new UsageError(`${id} requires both "fromWord" and "toWord" when using word bounds`);
        }
        const fps = params.fps ?? 30;
        const margin = params.margin ?? 0;
        if (fps <= 0) throw new UsageError("fps must be > 0");
        if (margin < 0) throw new UsageError("margin must be >= 0");

        const clocks = await loadClockContext(ctx);
        const byTime = params.from !== undefined;
        const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath, { optional: byTime });
        let spans = [];
        let asked = null;
        if (byTime) {
          const from = await resolveTimeSec(params.from, ctx, params.clock);
          const to = await resolveTimeSec(params.to, ctx, params.clock);
          if (to <= from) throw new UsageError(`${id} requires to > from`);
          spans.push({ from, to });
        } else {
          let indices;
          if (Array.isArray(params.wordIndices)) {
            if (params.wordIndices.length === 0) throw new UsageError("wordIndices cannot be empty");
            indices = params.wordIndices;
          } else if (params.fromWord !== undefined && params.toWord !== undefined) {
            const fw = Math.trunc(params.fromWord);
            const tw = Math.trunc(params.toWord);
            if (fw < 0 || tw < fw || tw >= aligned.total) {
              throw new OpError(`Invalid word range [${fw}, ${tw}] for ${aligned.total} words`, "NOT_FOUND");
            }
            indices = Array.from({ length: tw - fw + 1 }, (_, k) => fw + k);
          } else {
            throw new UsageError(`${id} requires wordIndices, fromWord+toWord, or from+to`);
          }
          const runs = heardRuns(aligned.words, wantedWords(indices, aligned.total));
          if (!runs.length) {
            throw new OpError(
              "None of those words is heard on the film (already cut, or the voice is off); voice search lists the heard ones",
              "NOT_FOUND",
            );
          }
          asked = new Set(runs.flatMap((r) => indicesOf(aligned.words, r.startPos, r.endPos)));
          spans = runs.map((r) =>
            wordRunSpan(clocks, aligned, r.startPos, r.endPos, margin, fps),
          );
        }

        const { result: applied, warnings } = await applySpans(ctx, clocks, spans, {
          aligned,
          asked,
          params,
          mode:
            params.mode ??
            (defaultMode === "lift" ? "lift" : params.lanes !== undefined ? "extract" : "timingCut"),
        });
        return {
          changed: applied.changed,
          warnings,
          result: { count: applied.cuts.length, ...applied },
        };
      },
    });
  };

  registerWordRangeEdit(
    "voice.cut",
    "cut",
    "Extract/cut selected word indices or time spans right-to-left into timing.json or target lanes",
  );
  registerWordRangeEdit(
    "voice.lift",
    "lift",
    "Lift selected word indices or time spans across target lanes leaving a gap",
  );

  registry.register({
    id: "voice.speaker.rename",
    namespace: "voice",
    summary: "Rename speaker tags in voice_map.json and .studio/speakers.json atomically",
    effect: "write",
    params: {
      from: { type: "string", required: true },
      to: { type: "string", required: true },
      range: { type: ["array", "object"], required: false },
      indices: { type: "array", required: false },
      clock: { type: "string", default: "scene" },
      voiceMapPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const fromName = validateSpeakerName(params.from, "from");
      const toName = validateSpeakerName(params.to, "to");

      const vmWritePath = resolveVoiceMapFile(ctx, params.voiceMapPath, { mustExist: true });
      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const scenesOf = new Map();
      for (const w of aligned.words) scenesOf.set(w.index, [...(scenesOf.get(w.index) ?? []), w.scene]);

      let rangeFrom = -Infinity;
      let rangeTo = Infinity;
      if (Array.isArray(params.range)) {
        if (params.range.length !== 2) throw new UsageError("range array must have [from, to]");
        rangeFrom = await resolveTimeSec(params.range[0], ctx, params.clock);
        rangeTo = await resolveTimeSec(params.range[1], ctx, params.clock);
        if (rangeTo <= rangeFrom) throw new UsageError("range requires to > from");
      } else if (isPlainObject(params.range)) {
        if (params.range.from === undefined || params.range.to === undefined) {
          throw new UsageError("range object requires both from and to");
        }
        rangeFrom = await resolveTimeSec(params.range.from, ctx, params.clock);
        rangeTo = await resolveTimeSec(params.range.to, ctx, params.clock);
        if (rangeTo <= rangeFrom) throw new UsageError("range requires to > from");
      }

      const idxSet = Array.isArray(params.indices) ? new Set(params.indices.map((n) => Math.trunc(n))) : null;
      const nextRaw = structuredClone(aligned.raw);
      const speakersMeta = readSpeakersFile(ctx);
      let renamedWords = 0;
      let renamedLines = 0;

      let cursor = 0;
      const renameWordObj = (w, lineSpeaker) => {
        if (!w || typeof w.w !== "string" || !Number.isFinite(w.s) || !Number.isFinite(w.e)) {
          return { matched: false, speaker: lineSpeaker ?? "narrator" };
        }
        const idx = cursor++;
        const idxStr = String(idx);
        const curSpeaker =
          (Object.hasOwn(speakersMeta.overrides, idxStr) ? speakersMeta.overrides[idxStr] : undefined) ??
          w.speaker ??
          w.speakerId ??
          lineSpeaker ??
          "narrator";
        if (curSpeaker !== fromName) return { matched: false, speaker: curSpeaker };
        const inRange = scenesOf.get(idx)?.some((c) => c.e > rangeFrom + 1e-9 && c.s < rangeTo - 1e-9);
        if (params.range && !inRange) return { matched: false, speaker: curSpeaker };
        if (idxSet && !idxSet.has(idx)) return { matched: false, speaker: curSpeaker };
        w.speaker = toName;
        if (w.speakerId !== undefined) w.speakerId = toName;
        speakersMeta.overrides[idxStr] = toName;
        renamedWords++;
        return { matched: true, speaker: toName };
      };

      if (Array.isArray(nextRaw.lines)) {
        for (const line of nextRaw.lines) {
          const lineSpeaker = line?.speaker ?? line?.speakerId ?? null;
          let lineMatched = 0;
          const wordSpeakersAfter = [];
          if (Array.isArray(line?.words)) {
            for (const w of line.words) {
              const res = renameWordObj(w, lineSpeaker);
              if (res.matched) lineMatched++;
              wordSpeakersAfter.push(res.speaker);
            }
          }
          const allWordsTarget =
            wordSpeakersAfter.length > 0
              ? wordSpeakersAfter.every((sp) => sp === toName)
              : lineSpeaker === fromName;
          if (lineMatched > 0 && allWordsTarget) {
            line.speaker = toName;
            if (line.speakerId !== undefined) line.speakerId = toName;
            renamedLines++;
          }
        }
      } else if (Array.isArray(nextRaw.words)) {
        for (const w of nextRaw.words) renameWordObj(w, null);
      }

      const dryRun = isDryRunCtx(params, ctx);
      if (!dryRun && ctx?.projectDir) {
        speakersMeta.renames.push({
          from: fromName,
          to: toName,
          renamedWords,
          at: new Date().toISOString(),
        });
        const prevEntry = Object.hasOwn(speakersMeta.speakers, toName) ? speakersMeta.speakers[toName] : null;
        speakersMeta.speakers[toName] = { ...prevEntry, updatedAt: new Date().toISOString() };
        const speakersPath = assertInsideDir(ctx.projectDir, ".studio/speakers.json", "Speakers config");
        atomicWriteJsonSync(vmWritePath, nextRaw, { compact: true });
        atomicWriteJsonSync(speakersPath, speakersMeta, { compact: false });
      }

      return {
        changed: [],
        result: {
          from: fromName,
          to: toName,
          renamedWords,
          renamedLines,
          voiceMapPath: vmWritePath,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "script.coverage",
    namespace: "script",
    summary: "Align narration.txt and voice_map.json against shots, cam, lights, and text to flag gaps and long shots",
    effect: "read",
    params: {
      maxShotSec: { type: "number", default: 4.0 },
      narrationPath: { type: "string", default: "src/narration.txt" },
      voiceMapPath: { type: "string", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const maxShotSec = params.maxShotSec ?? 4.0;
      if (maxShotSec <= 0) throw new UsageError("maxShotSec must be > 0");

      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath, { optional: true });
      const script = readNarrationScript(ctx, params.narrationPath, aligned);
      const lineCoverageBase = alignScriptLinesToVoice(script.lines, aligned);

      const shotsDoc = sortShots((await readDocSafe(ctx, "shots")).data ?? []);
      const camRes = await readDocSafe(ctx, "cam");
      const camKeys = Array.isArray(camRes?.data) ? camRes.data : (camRes?.data?.keys ?? []);
      const lightsRes = await readDocSafe(ctx, "lights");
      const lightKeys = Array.isArray(lightsRes?.data) ? lightsRes.data : (lightsRes?.data?.keys ?? []);
      const textItems = (await readDocSafe(ctx, "text")).data?.items ?? [];

      const totalDur = Math.max(
        clocks.duration ?? 0,
        aligned.words.length ? aligned.words.at(-1).scene.e : 0,
        shotsDoc.length ? (shotsDoc.at(-1).t ?? 0) + 1 : 0,
      );

      const shotSpans = shotsDoc.map((s, idx) => {
        const from = s.t ?? 0;
        const to = idx + 1 < shotsDoc.length ? (shotsDoc[idx + 1].t ?? totalDur) : Math.max(from, totalDur);
        return {
          shotIndex: idx,
          id: s.id ?? null,
          name: s.name ?? `Shot ${idx + 1}`,
          from: round3(from),
          to: round3(to),
          duration: round3(Math.max(0, to - from)),
        };
      });

      const lineCoverage = lineCoverageBase.map((lc) => {
        if (!lc.covered || !lc.scene) {
          return { ...lc, shots: [], camKeys: 0, lightKeys: 0, textItems: 0, issues: ["uncovered_narration"] };
        }
        const s = lc.scene.s;
        const e = lc.scene.e;
        const overlappingShots = shotSpans.filter((sh) => sh.to > s + 1e-6 && sh.from < e - 1e-6);
        const camCount = camKeys.filter((k) => k.t >= s - 1e-6 && k.t <= e + 1e-6).length;
        const lightCount = lightKeys.filter((k) => k.t >= s - 1e-6 && k.t <= e + 1e-6).length;
        const textCount = textItems.filter((it) => it.to > s + 1e-6 && it.from < e - 1e-6).length;
        const issues = [];
        if (overlappingShots.length === 0) issues.push("no_shot_coverage");
        if (overlappingShots.some((sh) => sh.duration > maxShotSec)) issues.push("long_single_shot");
        if (textCount === 0) issues.push("missing_caption");
        return {
          ...lc,
          shots: overlappingShots.map((sh) => sh.shotIndex),
          camKeys: camCount,
          lightKeys: lightCount,
          textItems: textCount,
          issues,
        };
      });

      const shotCoverage = shotSpans.map((sh) => {
        const camCount = camKeys.filter((k) => k.t >= sh.from - 1e-6 && k.t <= sh.to + 1e-6).length;
        const lightCount = lightKeys.filter((k) => k.t >= sh.from - 1e-6 && k.t <= sh.to + 1e-6).length;
        const textCount = textItems.filter((it) => it.to > sh.from + 1e-6 && it.from < sh.to - 1e-6).length;
        const linesInShot = lineCoverage
          .filter((lc) => lc.covered && lc.scene && lc.scene.e > sh.from + 1e-6 && lc.scene.s < sh.to - 1e-6)
          .map((lc) => lc.lineIndex);
        return {
          ...sh,
          exceedsMaxShotSec: sh.duration > maxShotSec,
          camKeys: camCount,
          lightKeys: lightCount,
          textItems: textCount,
          scriptLines: linesInShot,
        };
      });

      const uncoveredLines = lineCoverage.filter((lc) => !lc.covered).map((lc) => ({
        lineIndex: lc.lineIndex,
        text: lc.text,
      }));
      const longShots = shotCoverage.filter((sh) => sh.exceedsMaxShotSec);

      return {
        changed: [],
        result: {
          scriptSource: script.source,
          maxShotSec,
          totalScriptLines: lineCoverage.length,
          coveredScriptLines: lineCoverage.filter((lc) => lc.covered).length,
          uncoveredLines,
          longShots,
          lineCoverage,
          shotCoverage,
          summary: {
            coveragePct: lineCoverage.length
              ? round3((lineCoverage.filter((lc) => lc.covered).length / lineCoverage.length) * 100)
              : 100,
            uncoveredCount: uncoveredLines.length,
            longShotCount: longShots.length,
          },
        },
      };
    },
  });

  registry.register({
    id: "script.cues",
    namespace: "script",
    summary: "Resolve a narration phrase, regex, or line index to [from, to] across voice, scene, and heard clocks",
    effect: "read",
    params: {
      query: { type: "string", required: false },
      line: { type: "number", required: false },
      regex: { type: "string", required: false },
      narrationPath: { type: "string", default: "src/narration.txt" },
      voiceMapPath: { type: "string", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      if (params.query === undefined && params.line === undefined && params.regex === undefined) {
        throw new UsageError('script.cues requires "query", "line", or "regex"');
      }
      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const script = readNarrationScript(ctx, params.narrationPath, aligned);
      const lineAlignments = alignScriptLinesToVoice(script.lines, aligned);
      const cues = [];

      if (params.line !== undefined) {
        const lineIdx = Math.trunc(params.line);
        if (lineIdx < 0 || lineIdx >= lineAlignments.length) {
          throw new OpError(`Script line ${lineIdx} out of bounds (0..${Math.max(0, lineAlignments.length - 1)})`, "NOT_FOUND");
        }
        const entry = lineAlignments[lineIdx];
        if (!entry.covered) {
          throw new OpError(`Script line ${lineIdx} has no aligned voice timings`, "NOT_FOUND");
        }
        cues.push({
          lineIndex: entry.lineIndex,
          text: entry.text,
          voice: { from: entry.voice.s, to: entry.voice.e },
          scene: { from: entry.scene.s, to: entry.scene.e },
          heard: { from: entry.heard.s, to: entry.heard.e },
          duration: round3(entry.scene.e - entry.scene.s),
        });
        return { changed: [], result: { count: cues.length, cues } };
      }

      if (params.regex) {
        const re = compileRegexSafe(params.regex);
        for (const entry of lineAlignments) {
          if (entry.covered && re.test(entry.text)) {
            cues.push({
              lineIndex: entry.lineIndex,
              text: entry.text,
              voice: { from: entry.voice.s, to: entry.voice.e },
              scene: { from: entry.scene.s, to: entry.scene.e },
              heard: { from: entry.heard.s, to: entry.heard.e },
              duration: round3(entry.scene.e - entry.scene.s),
            });
          }
        }
      } else {
        const toks = tokenizeText(params.query);
        if (!toks.length) throw new UsageError("query cannot be empty");
        for (let i = 0; i + toks.length <= aligned.words.length; i++) {
          let ok = true;
          for (let j = 0; j < toks.length; j++) {
            if (aligned.words[i + j].norm !== toks[j]) {
              ok = false;
              break;
            }
          }
          if (ok) {
            const first = aligned.words[i];
            const last = aligned.words[i + toks.length - 1];
            cues.push({
              lineIndex: first.lineIndex,
              wordIndices: indicesOf(aligned.words, i, i + toks.length - 1),
              text: aligned.words
                .slice(i, i + toks.length)
                .map((w) => w.w)
                .join(" "),
              voice: { from: first.voice.s, to: last.voice.e },
              scene: { from: first.scene.s, to: last.scene.e },
              heard: { from: first.heard.s, to: last.heard.e },
              duration: round3(last.scene.e - first.scene.s),
            });
          }
        }
      }

      return { changed: [], result: { count: cues.length, cues } };
    },
  });

  registry.register({
    id: "script.toShots",
    namespace: "script",
    summary: "Generate aligned shot or marker stubs from narration sentences, paragraphs, or markers",
    effect: "write",
    params: {
      mode: { type: "string", enum: ["sentences", "paragraphs", "markers"], default: "sentences" },
      replace: { type: "boolean", default: false },
      target: { type: "string", enum: ["shots", "markers"], default: "shots" },
      minShotSec: { type: "number", default: 1.0 },
      narrationPath: { type: "string", default: "src/narration.txt" },
      voiceMapPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    async run(params, ctx) {
      assertSafeInput(params);
      const mode = params.mode ?? "sentences";
      const target = params.target ?? "shots";
      const minShotSec = params.minShotSec ?? 1.0;
      if (minShotSec <= 0) throw new UsageError("minShotSec must be > 0");

      const clocks = await loadClockContext(ctx);
      const aligned = await loadAlignedWords(ctx, clocks, params.voiceMapPath);
      if (aligned.words.length === 0) {
        throw new OpError("No aligned words found in voice_map.json", "EMPTY");
      }

      const segments = [];
      if (mode === "sentences") {
        let cur = [];
        for (const w of aligned.words) {
          cur.push(w);
          if (/[.!?…]["')\]]*$/.test(w.w)) {
            segments.push({
              from: cur[0].scene.s,
              to: cur.at(-1).scene.e,
              text: cur.map((x) => x.w).join(" "),
            });
            cur = [];
          }
        }
        if (cur.length) {
          segments.push({
            from: cur[0].scene.s,
            to: cur.at(-1).scene.e,
            text: cur.map((x) => x.w).join(" "),
          });
        }
      } else if (mode === "paragraphs") {
        const script = readNarrationScript(ctx, params.narrationPath, aligned);
        const paras = script.paragraphs.length ? script.paragraphs : script.lines;
        const alignedParas = alignScriptLinesToVoice(paras, aligned).filter((p) => p.covered && p.scene);
        if (alignedParas.length > 0) {
          for (const p of alignedParas) {
            segments.push({ from: p.scene.s, to: p.scene.e, text: p.text });
          }
        } else {
          for (const l of aligned.lines) {
            segments.push({ from: l.scene.s, to: l.scene.e, text: l.text });
          }
        }
      } else {
        const markersGot = await readDocSafe(ctx, "markers");
        const mItems = Array.isArray(markersGot.data?.items)
          ? markersGot.data.items
          : Array.isArray(markersGot.data)
            ? markersGot.data
            : [];
        if (mItems.length > 0) {
          const sortedM = [...mItems].sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
          for (let i = 0; i < sortedM.length; i++) {
            const m = sortedM[i];
            const mf = m.t ?? m.from ?? 0;
            const mt = m.to ?? (m.duration ? mf + m.duration : (sortedM[i + 1]?.t ?? mf + minShotSec));
            const insideWords = aligned.words.filter((w) => w.scene.s >= mf - 1e-6 && w.scene.s < mt);
            segments.push({
              from: round6(mf),
              to: round6(Math.max(mf + 0.1, mt)),
              text: m.name ?? (insideWords.map((w) => w.w).join(" ") || `Marker ${i + 1}`),
            });
          }
        } else {
          for (const l of aligned.lines) {
            segments.push({ from: l.scene.s, to: l.scene.e, text: l.text });
          }
        }
      }

      const compactSegs = [];
      for (const seg of segments) {
        const prev = compactSegs.at(-1);
        if (prev && seg.from - prev.from < minShotSec) {
          prev.to = Math.max(prev.to, seg.to);
          prev.text = `${prev.text} ${seg.text}`.trim();
        } else {
          compactSegs.push({ ...seg });
        }
      }

      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);

      if (target === "markers") {
        const got = await readDocSafe(ctx, "markers");
        const rawData = got.data ?? { items: [] };
        const isArr = Array.isArray(rawData);
        const existing = isArr ? rawData : (rawData.items ?? []);
        const created = compactSegs.map((seg, idx) => ({
          id: randomUUID(),
          t: round3(seg.from),
          duration: round3(Math.max(0.1, seg.to - seg.from)),
          name: seg.text.slice(0, 60) || `Cue ${idx + 1}`,
          kind: "segmentation",
          comment: seg.text,
        }));
        const merged = params.replace ? created : [...existing, ...created];
        merged.sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
        const nextDoc = isArr ? merged : { ...rawData, items: merged };
        validateDocSchema("markers", nextDoc, ctx?.projectDir ?? process.cwd());
        if (!skipStage) {
          await ctx.write("markers", got.version, nextDoc);
        }
        return {
          changed: skipStage ? [] : ["markers"],
          result: { target, mode, createdCount: created.length, items: created, dryRun },
        };
      }

      const got = await readDocSafe(ctx, "shots");
      const existingShots = sortShots(Array.isArray(got.data) ? structuredClone(got.data) : []);
      const created = compactSegs.map((seg, idx) => ({
        id: randomUUID(),
        t: round3(idx === 0 && params.replace ? 0 : seg.from),
        name: seg.text.slice(0, 48) || `Shot ${idx + 1}`,
        what: seg.text,
      }));

      let nextShots;
      if (params.replace || existingShots.length === 0) {
        nextShots = created.length ? created : [{ id: randomUUID(), t: 0, name: "Shot 1" }];
        if (nextShots[0].t > 0) nextShots[0].t = 0;
      } else {
        nextShots = [...existingShots];
        for (const stub of created) {
          const tooClose = nextShots.some((s) => Math.abs((s.t ?? 0) - stub.t) < 0.25);
          if (!tooClose) nextShots.push(stub);
        }
        nextShots = sortShots(nextShots);
      }

      validateDocSchema("shots", nextShots, ctx?.projectDir ?? process.cwd());
      if (!skipStage) {
        await ctx.write("shots", got.version, nextShots);
      }
      return {
        changed: skipStage ? [] : ["shots"],
        result: { target, mode, createdCount: created.length, totalShots: nextShots.length, shots: nextShots, dryRun },
      };
    },
  });
};
