import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { LINKAGE_DEFAULTS, recordLinkage, timingPlan } from "../linkage.mjs";
import { atomicWriteJsonSync } from "../safe-fs.mjs";
import { compileTiming, joinRanges } from "../timing.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { warp } from "../warp.mjs";
import { isPlainObject, OpError, parseTimeValue, stripBom, UsageError } from "./args.mjs";
import { sortCamKeys, sortShots } from "./cam-shots.mjs";
import { readEditConfig, readPackageConfig, resolveDocName, validateDocSchema } from "./registry.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000;
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
const MIN_SEG = 0.01;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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
    const voiceWarp = bundle.edit?.voice?.warp ?? [];
    const pictureClock = compileTiming(bundle.timing ?? {}, bundle.duration);
    return { ...bundle, voiceWarp, pictureClock };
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
  return { timing, shots, edit, duration, voiceWarp, pictureClock };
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

const voiceToScene = (voiceWarp, t) => warp(voiceWarp, t, 0, 1);
const sceneToHeard = (pictureClock, t) => pictureClock.outputAt(t);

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

const loadAlignedWords = (ctx, clocks, voiceMapPath, { optional = false } = {}) => {
  const vmPath = resolveVoiceMapFile(ctx, voiceMapPath, { mustExist: !optional });
  if (!existsSync(vmPath)) {
    return { vmPath, raw: null, words: [], lines: [] };
  }
  const raw = JSON.parse(stripBom(readFileSync(vmPath, "utf8")));
  const speakersMeta = readSpeakersFile(ctx);
  const words = [];
  const lines = [];

  const pushWord = (w, lineIndex, lineSpeaker) => {
    if (!w || typeof w.w !== "string" || !Number.isFinite(w.s) || !Number.isFinite(w.e)) return;
    const idx = words.length;
    const idxStr = String(idx);
    const speaker =
      (Object.hasOwn(speakersMeta.overrides, idxStr) ? speakersMeta.overrides[idxStr] : undefined) ??
      w.speaker ??
      w.speakerId ??
      lineSpeaker ??
      "narrator";
    const vs = round6(w.s);
    const ve = round6(Math.max(w.s, w.e));
    const ss = round6(voiceToScene(clocks.voiceWarp, vs));
    const se = round6(Math.max(ss, voiceToScene(clocks.voiceWarp, ve)));
    const hs = round6(sceneToHeard(clocks.pictureClock, ss));
    const he = round6(Math.max(hs, sceneToHeard(clocks.pictureClock, se)));
    const entry = {
      index: idx,
      lineIndex,
      w: w.w,
      norm: normalizeToken(w.w),
      speaker,
      voice: { s: vs, e: ve },
      scene: { s: ss, e: se },
      heard: { s: hs, e: he },
    };
    words.push(entry);
    return entry;
  };

  if (Array.isArray(raw.lines) && raw.lines.length > 0) {
    raw.lines.forEach((line, lineIndex) => {
      const lineSpeaker = line?.speaker ?? line?.speakerId ?? null;
      const lineWords = [];
      if (Array.isArray(line?.words)) {
        for (const w of line.words) {
          const item = pushWord(w, lineIndex, lineSpeaker);
          if (item) lineWords.push(item);
        }
      }
      const ls = lineWords.length ? lineWords[0].voice.s : round6(line?.s ?? 0);
      const le = lineWords.length ? lineWords.at(-1).voice.e : round6(line?.e ?? ls);
      const ss = round6(voiceToScene(clocks.voiceWarp, ls));
      const se = round6(Math.max(ss, voiceToScene(clocks.voiceWarp, le)));
      lines.push({
        lineIndex,
        text: line?.text ?? lineWords.map((x) => x.w).join(" "),
        speaker: lineSpeaker ?? lineWords[0]?.speaker ?? "narrator",
        voice: { s: ls, e: le },
        scene: { s: ss, e: se },
        heard: {
          s: round6(sceneToHeard(clocks.pictureClock, ss)),
          e: round6(sceneToHeard(clocks.pictureClock, se)),
        },
        wordIndices: lineWords.map((x) => x.index),
      });
    });
  } else if (Array.isArray(raw.words)) {
    for (const w of raw.words) pushWord(w, 0, null);
    if (words.length) {
      lines.push({
        lineIndex: 0,
        text: words.map((x) => x.w).join(" "),
        speaker: words[0].speaker,
        voice: { s: words[0].voice.s, e: words.at(-1).voice.e },
        scene: { s: words[0].scene.s, e: words.at(-1).scene.e },
        heard: { s: words[0].heard.s, e: words.at(-1).heard.e },
        wordIndices: words.map((x) => x.index),
      });
    }
  }

  return { vmPath, raw, words, lines };
};

const detectPauses = (words, minPause) => {
  const pauses = [];
  for (let i = 0; i < words.length - 1; i++) {
    const prev = words[i];
    const next = words[i + 1];
    const durScene = round6(next.scene.s - prev.scene.e);
    if (durScene >= minPause - 1e-9) {
      pauses.push({
        afterWordIndex: prev.index,
        beforeWordIndex: next.index,
        duration: durScene,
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

const snapWordRunSpan = (words, startIdx, endIdx, margin, fps) => {
  const prevKept = startIdx > 0 ? words[startIdx - 1] : null;
  const nextKept = endIdx + 1 < words.length ? words[endIdx + 1] : null;
  const safeMin = prevKept ? prevKept.scene.e : 0;
  const safeMax = nextKept ? nextKept.scene.s : Infinity;
  const rawFrom = Math.max(safeMin, words[startIdx].scene.s - margin);
  const rawTo = Math.min(safeMax, words[endIdx].scene.e + margin);

  const floorFrom = Math.floor(rawFrom * fps + 1e-9) / fps;
  let from = floorFrom >= safeMin - 1e-9 ? floorFrom : Math.ceil(safeMin * fps - 1e-9) / fps;
  const ceilTo = Math.ceil(rawTo * fps - 1e-9) / fps;
  let to = ceilTo <= safeMax + 1e-9 ? ceilTo : Math.floor(safeMax * fps + 1e-9) / fps;

  from = round6(Math.max(safeMin, from));
  to = round6(Math.min(safeMax, to));
  if (to <= from + 1e-6) {
    from = round6(Math.max(safeMin, Math.ceil(words[startIdx].scene.s * fps - 1e-9) / fps));
    to = round6(Math.min(safeMax, Math.floor(words[endIdx].scene.e * fps + 1e-9) / fps));
  }
  if (to <= from + 1e-6) return null;
  return { from, to };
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

const applyLiftToDoc = (docName, data, from, to) => {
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
    const bedRes = liftSpanItems(data.beds ?? [], from, to, { adjustAudioStart: true });
    const sfxBefore = (data.sfx ?? []).length;
    const sfx = (data.sfx ?? []).filter((s) => s.at < from - 1e-9 || s.at >= to - 1e-9);
    return {
      data: { ...data, beds: bedRes.items, sfx },
      modified: bedRes.changed > 0 || sfx.length !== sfxBefore,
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

const applyRippleToDoc = (docName, data, at, delta) => {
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

const applySpansRightToLeft = async (ctx, rawSpans, { mode, lanesParam, linked, dryRun, skipStage = false }) => {
  const merged = joinRanges(rawSpans.map((s) => ({ from: round6(s.from), to: round6(s.to) }))).filter(
    (s) => s.to > s.from + 1e-6,
  );
  const rightToLeft = [...merged].sort((a, b) => b.from - a.from);
  const totalRemovedSec = round3(rightToLeft.reduce((acc, s) => acc + (s.to - s.from), 0));

  if (rightToLeft.length === 0) {
    return { changed: [], cuts: [], totalRemovedSec: 0, mode, lanes: [], dryRun };
  }

  if (mode === "timingCut") {
    const got = await readDocSafe(ctx, "timing");
    const timing = structuredClone(got.data ?? {});
    const before = timingPlan(timing);
    timing.cuts = joinRanges([...(timing.cuts ?? []), ...rightToLeft]);
    const after = timingPlan(timing);
    if (timing.layerKinds || timing.layers) {
      recordLinkage(timing, before, after, true, LINKAGE_DEFAULTS);
    }
    validateDocSchema("timing", timing, ctx?.projectDir ?? process.cwd());
    if (!skipStage) {
      await ctx.write("timing", got.version, timing);
    }
    return {
      changed: skipStage ? [] : ["timing"],
      cuts: rightToLeft,
      totalRemovedSec,
      mode,
      lanes: ["timing"],
      dryRun,
    };
  }

  const lanes = await resolveLanes(lanesParam, linked, ctx);
  const changed = [];
  for (const lane of lanes) {
    const got = await ctx.read(lane).catch(() => null);
    if (!got?.exists) continue;
    let curData = structuredClone(got.data);
    let touched = false;
    for (const span of rightToLeft) {
      const lifted = applyLiftToDoc(lane, curData, span.from, span.to);
      curData = lifted.data;
      if (lifted.modified) touched = true;
      if (mode === "extract") {
        const rippled = applyRippleToDoc(lane, curData, span.to, -(span.to - span.from));
        curData = rippled.data;
        if (rippled.shifted > 0) touched = true;
      }
    }
    if (touched) {
      validateDocSchema(lane, curData, ctx?.projectDir ?? process.cwd());
      if (!skipStage) {
        await ctx.write(lane, got.version, curData);
      }
      changed.push(lane);
    }
  }
  return {
    changed: skipStage ? [] : changed,
    cuts: rightToLeft,
    totalRemovedSec,
    mode,
    lanes,
    dryRun,
  };
};

const groupIndicesIntoRuns = (indices, maxLen) => {
  const clean = [...new Set(indices.map((n) => Math.trunc(n)))].sort((a, b) => a - b);
  for (const idx of clean) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= maxLen) {
      throw new OpError(`Word index ${idx} out of bounds (0..${Math.max(0, maxLen - 1)})`, "NOT_FOUND");
    }
  }
  const runs = [];
  for (const idx of clean) {
    const last = runs.at(-1);
    if (last && idx === last.endIdx + 1) last.endIdx = idx;
    else runs.push({ startIdx: idx, endIdx: idx });
  }
  return runs;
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
    const matched = [];
    while (wi < words.length && ti < toks.length) {
      if (words[wi].norm === toks[ti]) {
        matched.push(words[wi]);
        wi++;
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
    cursor = matched.at(-1).index + 1;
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const from =
        params.from !== undefined ? await resolveTimeSec(params.from, ctx, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await resolveTimeSec(params.to, ctx, params.clock) : Infinity;

      const filteredWords = aligned.words.filter((w) => {
        if (w.scene.e <= from + 1e-9 || w.scene.s >= to - 1e-9) return false;
        if (params.speaker && w.speaker !== params.speaker) return false;
        return true;
      });
      const allPauses = detectPauses(aligned.words, params.minPause ?? 0.35);
      const pauses = allPauses.filter((p) => {
        if (p.scene.to <= from + 1e-9 || p.scene.from >= to - 1e-9) return false;
        if (params.speaker) {
          const prevSp = aligned.words[p.afterWordIndex]?.speaker;
          const nextSp = aligned.words[p.beforeWordIndex]?.speaker;
          if (prevSp !== params.speaker || nextSp !== params.speaker) return false;
        }
        return true;
      });

      const speakerStats = Object.create(null);
      for (const w of filteredWords) {
        if (!Object.hasOwn(speakerStats, w.speaker)) {
          speakerStats[w.speaker] = { wordCount: 0, spokenSec: 0 };
        }
        speakerStats[w.speaker].wordCount++;
        speakerStats[w.speaker].spokenSec += Math.max(0, w.scene.e - w.scene.s);
      }
      const spanSec =
        filteredWords.length > 0
          ? Math.max(0.001, filteredWords.at(-1).scene.e - filteredWords[0].scene.s)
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
          words: filteredWords,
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const kind = params.kind ?? "word";

      if (kind === "pause") {
        const allPauses = detectPauses(aligned.words, params.minPause ?? 0.35);
        const pauses = params.speaker
          ? allPauses.filter(
              (p) =>
                aligned.words[p.afterWordIndex]?.speaker === params.speaker &&
                aligned.words[p.beforeWordIndex]?.speaker === params.speaker,
            )
          : allPauses;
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
            wordIndices: Array.from(
              { length: m.endIdx - m.startIdx + 1 },
              (_, k) => m.startIdx + k,
            ),
            text: aligned.words
              .slice(m.startIdx, m.endIdx + 1)
              .map((w) => w.w)
              .join(" "),
            filler: m.filler,
            speaker: first.speaker,
            voice: { s: first.voice.s, e: last.voice.e },
            scene: { s: first.scene.s, e: last.scene.e },
            heard: { s: first.heard.s, e: last.heard.e },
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
              wordIndices: Array.from({ length: queryToks.length }, (_, k) => i + k),
              text: aligned.words
                .slice(i, i + queryToks.length)
                .map((w) => w.w)
                .join(" "),
              speaker: first.speaker,
              voice: { s: first.voice.s, e: last.voice.e },
              scene: { s: first.scene.s, e: last.scene.e },
              heard: { s: first.heard.s, e: last.heard.e },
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const allPauses = detectPauses(aligned.words, minPause);
      const pauses = params.speaker
        ? allPauses.filter(
            (p) =>
              aligned.words[p.afterWordIndex]?.speaker === params.speaker &&
              aligned.words[p.beforeWordIndex]?.speaker === params.speaker,
          )
        : allPauses;

      const spans = [];
      for (const p of pauses) {
        const rawFrom = p.scene.from + margin;
        const rawTo = p.scene.to - margin;
        const from = round6(Math.max(p.scene.from, Math.ceil(rawFrom * fps - 1e-9) / fps));
        const to = round6(Math.min(p.scene.to, Math.floor(rawTo * fps + 1e-9) / fps));
        if (to - from >= 1 / fps - 1e-9) {
          spans.push({ from, to });
        }
      }

      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
      const applied = await applySpansRightToLeft(ctx, spans, {
        mode: params.mode ?? "timingCut",
        lanesParam: params.lanes,
        linked: params.linked ?? true,
        dryRun,
        skipStage,
      });

      return {
        changed: applied.changed,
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
      const hits = matchFillers(aligned.words, params.fillers, params.speaker);
      const spans = [];
      for (const hit of hits) {
        const span = snapWordRunSpan(aligned.words, hit.startIdx, hit.endIdx, margin, fps);
        if (span) spans.push(span);
      }

      const dryRun = isDryRunCtx(params, ctx);
      const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
      const applied = await applySpansRightToLeft(ctx, spans, {
        mode: params.mode ?? "timingCut",
        lanesParam: params.lanes,
        linked: params.linked ?? true,
        dryRun,
        skipStage,
      });

      return {
        changed: applied.changed,
        result: {
          matchedFillers: hits.map((h) => ({
            filler: h.filler,
            wordIndices: Array.from({ length: h.endIdx - h.startIdx + 1 }, (_, k) => h.startIdx + k),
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

        let spans = [];
        if (params.from !== undefined && params.to !== undefined) {
          const from = await resolveTimeSec(params.from, ctx, params.clock);
          const to = await resolveTimeSec(params.to, ctx, params.clock);
          if (to <= from) throw new UsageError(`${id} requires to > from`);
          spans.push({ from, to });
        } else {
          const clocks = await loadClockContext(ctx);
          const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
          let runs = [];
          if (Array.isArray(params.wordIndices)) {
            if (params.wordIndices.length === 0) throw new UsageError("wordIndices cannot be empty");
            runs = groupIndicesIntoRuns(params.wordIndices, aligned.words.length);
          } else if (params.fromWord !== undefined && params.toWord !== undefined) {
            const fw = Math.trunc(params.fromWord);
            const tw = Math.trunc(params.toWord);
            if (fw < 0 || tw < fw || tw >= aligned.words.length) {
              throw new OpError(
                `Invalid word range [${fw}, ${tw}] for ${aligned.words.length} words`,
                "NOT_FOUND",
              );
            }
            runs = [{ startIdx: fw, endIdx: tw }];
          } else {
            throw new UsageError(`${id} requires wordIndices, fromWord+toWord, or from+to`);
          }
          for (const run of runs) {
            const s = snapWordRunSpan(aligned.words, run.startIdx, run.endIdx, margin, fps);
            if (s) spans.push(s);
          }
        }

        const mode =
          params.mode ?? (defaultMode === "lift" ? "lift" : params.lanes !== undefined ? "extract" : "timingCut");
        const dryRun = isDryRunCtx(params, ctx);
        const skipStage = Boolean(params?.dryRun && !ctx?.dryRun);
        const applied = await applySpansRightToLeft(ctx, spans, {
          mode,
          lanesParam: params.lanes,
          linked: params.linked ?? true,
          dryRun,
          skipStage,
        });
        return {
          changed: applied.changed,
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);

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
        const sceneS = voiceToScene(clocks.voiceWarp, w.s);
        const sceneE = voiceToScene(clocks.voiceWarp, w.e);
        const curSpeaker =
          (Object.hasOwn(speakersMeta.overrides, idxStr) ? speakersMeta.overrides[idxStr] : undefined) ??
          w.speaker ??
          w.speakerId ??
          lineSpeaker ??
          "narrator";
        if (curSpeaker !== fromName) return { matched: false, speaker: curSpeaker };
        if (sceneE <= rangeFrom + 1e-9 || sceneS >= rangeTo - 1e-9) return { matched: false, speaker: curSpeaker };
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath, { optional: true });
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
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
              wordIndices: Array.from({ length: toks.length }, (_, k) => i + k),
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
      const aligned = loadAlignedWords(ctx, clocks, params.voiceMapPath);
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
