import { randomUUID } from "node:crypto";

import { compileCameraClock } from "../camera-clock.mjs";
import { compileLayerTiming } from "../layer-timing.mjs";
import { LINKAGE_DEFAULTS, LINKAGE_KINDS, recordLinkage, timingPlan } from "../linkage.mjs";
import { openSound, probeAudio } from "../sound.mjs";
import { compileTiming, deleteFreeze, joinRanges, replaceSpeed } from "../timing.mjs";
import { warp } from "../warp.mjs";
import { isPlainObject, OpError, parseTimeValue, UsageError } from "./args.mjs";
import { sampleCamPoseHelper, sortCamKeys, sortShots } from "./cam-shots.mjs";
import { readPackageConfig, resolveDocName } from "./registry.mjs";

export const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
export const MIN_SEG = 0.01;

export const defaultLaneList = async (ctx) => {
  const conf = readPackageConfig(ctx.projectDir);
  const keyDocs = Object.keys(conf.keyFiles ?? {}).map((_, i) => `keys/${i}`);
  const candidates = ["cam", "shots", "text", "sound", "lights", "adjustment", "openfilm", "markers", ...keyDocs];
  const existing = [];
  for (const name of candidates) {
    const got = await ctx.read(name).catch(() => null);
    if (got?.exists) existing.push(name);
  }
  return existing;
};

export const resolveLanes = async (lanesParam, linked, ctx) => {
  const conf = readPackageConfig(ctx.projectDir);
  const keyDocs = Object.keys(conf.keyFiles ?? {}).map((_, i) => `keys/${i}`);
  if (lanesParam === undefined) {
    if (linked === false) return ["cam", "shots"];
    return defaultLaneList(ctx);
  }
  const rawList = Array.isArray(lanesParam) ? lanesParam : [lanesParam];
  if (rawList.includes("all")) {
    return defaultLaneList(ctx);
  }
  const out = new Set();
  for (const entry of rawList) {
    if (entry === "keys/*") {
      for (const kd of keyDocs) out.add(kd);
    } else {
      out.add(resolveDocName(entry, ctx.projectDir));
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
        if (nt < 0) {
          throw new OpError(`Ripple shift moves key at t=${k.t} to negative time ${nt}`, "NEGATIVE_TIME");
        }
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

export const applyRippleToDoc = (docName, data, at, delta) => {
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
    return {
      data: Array.isArray(data) ? nextKeys : { ...data, keys: nextKeys },
      shifted,
    };
  }
  if (docName === "text" || docName === "adjustment" || docName === "openfilm") {
    const items = Array.isArray(data.items) ? data.items : [];
    let shifted = 0;
    const nextItems = items.flatMap((it) => {
      if (it.from >= at - 1e-9) {
        const nf = round6(it.from + delta);
        const nt = round6(it.to + delta);
        if (nf < 0 || nt <= nf) {
          throw new OpError(`Ripple shift produces invalid span [${nf}, ${nt}]`, "NEGATIVE_TIME");
        }
        shifted++;
        return [{ ...it, from: nf, to: nt }];
      }
      if (it.to > at + 1e-9) {
        const nt = round6(it.to + delta);
        if (nt <= it.from) {
          throw new OpError(`Ripple shift collapses span [${it.from}, ${nt}]`, "NEGATIVE_TIME");
        }
        shifted++;
        return [{ ...it, to: nt }];
      }
      return [it];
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
    return {
      data: Array.isArray(data) ? nextItems : { ...data, items: nextItems },
      shifted,
    };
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

const liftSpanItems = (
  items,
  from,
  to,
  { adjustAudioStart = false, adjustOpenfilmOffset = false } = {},
) => {
  let removed = 0;
  let trimmed = 0;
  let split = 0;
  const out = [];
  for (const it of items) {
    if (it.to <= from + 1e-9 || it.from >= to - 1e-9) {
      out.push(it);
      continue;
    }
    if (it.from >= from - 1e-9 && it.to <= to + 1e-9) {
      removed++;
      continue;
    }
    if (it.from < from - 1e-9 && it.to > to + 1e-9) {
      split++;
      const left = { ...structuredClone(it), to: round6(from) };
      const right = {
        ...structuredClone(it),
        ...(it.id !== undefined ? { id: randomUUID() } : {}),
        from: round6(to),
      };
      if (adjustAudioStart) {
        right.start = round6((it.start ?? 0) + (to - it.from) * (it.rate ?? 1));
      }
      if (adjustOpenfilmOffset) {
        right.offset = round6((it.offset ?? 0) + (to - it.from) * (it.rate ?? 1));
      }
      out.push(left, right);
      continue;
    }
    if (it.from < from - 1e-9 && it.to > from + 1e-9) {
      trimmed++;
      out.push({ ...it, to: round6(from) });
      continue;
    }
    trimmed++;
    const nextItem = { ...it, from: round6(to) };
    if (adjustAudioStart) {
      nextItem.start = round6((it.start ?? 0) + (to - it.from) * (it.rate ?? 1));
    }
    if (adjustOpenfilmOffset) {
      nextItem.offset = round6((it.offset ?? 0) + (to - it.from) * (it.rate ?? 1));
    }
    out.push(nextItem);
  }
  return { items: out, removed, trimmed, split };
};

export const applyLiftToDoc = (docName, data, from, to) => {
  if (docName === "cam") {
    const rows = sortCamKeys(Array.isArray(data) ? data : []);
    const kept = rows.filter((k) => k.t <= from + 1e-9 || k.t >= to - 1e-9);
    const removed = rows.length - kept.length;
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
    return { data: cleaned, removed, trimmed: 0, split: 0 };
  }
  if (docName === "shots") {
    const rows = sortShots(Array.isArray(data) ? data : []);
    const kept = rows.filter((s, i) => i === 0 || s.t < from - 1e-9 || s.t >= to - 1e-9);
    return { data: kept, removed: rows.length - kept.length, trimmed: 0, split: 0 };
  }
  if (docName === "lights") {
    const keys = Array.isArray(data) ? data : (data.keys ?? []);
    const kept = keys.filter((k) => k.t <= from + 1e-9 || k.t >= to - 1e-9);
    return {
      data: Array.isArray(data) ? kept : { ...data, keys: kept },
      removed: keys.length - kept.length,
      trimmed: 0,
      split: 0,
    };
  }
  if (docName === "text" || docName === "adjustment" || docName === "openfilm") {
    const res = liftSpanItems(data.items ?? [], from, to, {
      adjustOpenfilmOffset: docName === "openfilm",
    });
    return { data: { ...data, items: res.items }, ...res };
  }
  if (docName === "sound") {
    const bedRes = liftSpanItems(data.beds ?? [], from, to, { adjustAudioStart: true });
    const sfxBefore = (data.sfx ?? []).length;
    const sfx = (data.sfx ?? []).filter((s) => s.at < from - 1e-9 || s.at >= to - 1e-9);
    return {
      data: { ...data, beds: bedRes.items, sfx },
      removed: bedRes.removed + (sfxBefore - sfx.length),
      trimmed: bedRes.trimmed,
      split: bedRes.split,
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
      removed: items.length - kept.length,
      trimmed: 0,
      split: 0,
    };
  }
  if (docName.startsWith("keys/")) {
    const res = mutateTimedTreeLift(data, from, to);
    return { data: res.data, removed: res.removed, trimmed: 0, split: 0 };
  }
  return { data, removed: 0, trimmed: 0, split: 0 };
};

export const findGapsInSpans = (spans) => {
  if (!spans.length) return [];
  const sorted = [...spans].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged = [];
  for (const s of sorted) {
    const last = merged.at(-1);
    if (last && s.from <= last.to + 1e-6) last.to = Math.max(last.to, s.to);
    else merged.push({ from: s.from, to: s.to });
  }
  const gaps = [];
  if (merged[0].from > 1e-4) gaps.push({ from: 0, to: merged[0].from });
  for (let i = 1; i < merged.length; i++) {
    if (merged[i].from - merged[i - 1].to > 1e-4) {
      gaps.push({ from: merged[i - 1].to, to: merged[i].from });
    }
  }
  return gaps;
};

const withTimingMutation = async (ctx, fn, { linkLayers = true } = {}) => {
  const got = await ctx.readOrDefault("timing");
  const timing = structuredClone(got.data ?? {});
  const before = timingPlan(timing);
  const out = await fn(timing);
  const after = timingPlan(timing);
  if (linkLayers && (timing.layerKinds || timing.layers)) {
    recordLinkage(timing, before, after, true, LINKAGE_DEFAULTS);
  }
  await ctx.write("timing", got.version, timing);
  return { timing, out };
};

export const PASTE_ATTR_KEYS = {
  cam: ["fov", "mm", "dollyZoomScale", "focus", "fstop", "handheld", "wave", "roll", "bob", "motion", "ease", "easeChannels", "matchSpeed", "reversePath"],
  shots: ["camera", "optics", "shutter", "adjust", "anim", "cameraClock"],
  text: ["kind", "preset", "x", "y", "font", "weight", "bold", "italic", "upper", "size", "line", "spacing", "align", "color", "opacity", "scale", "rotate", "stroke", "background", "shadow", "safeArea", "seamlessGap", "stripPunctuation", "in", "out", "read"],
  adjustment: ["grade"],
  lights: ["preset", "key", "fill", "rim", "world", "fog", "godrays", "ease"],
  sound: ["gain", "gainKeys", "fadeIn", "fadeOut", "filters", "reverb", "spatial", "pan", "rate", "pitch", "changePitch", "reverse", "voiceFilter", "voiceStrength", "dialogue"],
};

export const findSoundClip = (soundDoc, { id, index, list }) => {
  const lists = list ? [list] : ["beds", "sfx"];
  for (const ln of lists) {
    const arr = soundDoc[ln] ?? [];
    if (id !== undefined) {
      const idx = arr.findIndex((c) => c.id === id);
      if (idx >= 0) return { list: ln, index: idx, clip: arr[idx] };
    } else if (index !== undefined && arr[index]) {
      return { list: ln, index, clip: arr[index] };
    }
  }
  return null;
};

export const probeClipDuration = (projectDir, clipName) => {
  if (!clipName) return null;
  try {
    const conf = readPackageConfig(projectDir);
    const svc = openSound(projectDir, conf);
    const file = svc?.fileOf(clipName);
    if (!file) return null;
    const probed = probeAudio(file);
    return probed?.seconds ?? null;
  } catch {
    return null;
  }
};

const computeSlipOracle = async (params, ctx) => {
  const lane = params.lane ? resolveDocName(params.lane, ctx.projectDir) : "sound";
  const delta = params.delta;

  if (lane === "sound") {
    const got = await ctx.readOrDefault("sound");
    const found = findSoundClip(got.data, params);
    if (!found) throw new OpError("Audio clip not found for slip", "NOT_FOUND");
    const { clip, list, index } = found;
    const isBed = list === "beds";
    const from = isBed ? clip.from : clip.at;
    const dur = isBed ? clip.to - clip.from : (clip.length ?? 1);
    const to = round6(from + dur);
    const curIn = clip.start ?? 0;
    const curOut = round6(curIn + dur);
    const sourceDur =
      params.sourceDuration ?? probeClipDuration(ctx.projectDir, clip.name) ?? Infinity;
    const maxIn = Number.isFinite(sourceDur) ? Math.max(0, sourceDur - dur) : Infinity;
    const rawIn = curIn + delta;
    const nextIn = round6(Math.max(0, Math.min(maxIn, rawIn)));
    const nextOut = round6(nextIn + dur);
    const atLimit =
      Math.abs(nextIn - rawIn) > 1e-6 ||
      nextIn <= 1e-6 ||
      (Number.isFinite(maxIn) && Math.abs(nextIn - maxIn) <= 1e-6);
    const arr = got.data[list] ?? [];
    const prevClip = index > 0 ? arr[index - 1] : null;
    const nextClip = index + 1 < arr.length ? arr[index + 1] : null;
    return {
      lane: "sound",
      list,
      index,
      got,
      id: clip.id ?? null,
      previous: prevClip
        ? { id: prevClip.id ?? null, from: prevClip.from ?? prevClip.at, to: prevClip.to ?? prevClip.at }
        : { in: curIn, out: curOut, from, to },
      in: nextIn,
      out: nextOut,
      next: nextClip
        ? { id: nextClip.id ?? null, from: nextClip.from ?? nextClip.at, to: nextClip.to ?? nextClip.at }
        : { in: nextIn, out: nextOut, from, to },
      delta,
      appliedDelta: round6(nextIn - curIn),
      atLimit,
    };
  }

  if (lane === "openfilm") {
    const got = await ctx.readOrDefault("openfilm");
    const items = got.data.items ?? [];
    const index =
      params.id !== undefined
        ? items.findIndex((it) => it.id === params.id)
        : (params.index ?? -1);
    if (index < 0 || !items[index]) throw new OpError("OpenFilm item not found for slip", "NOT_FOUND");
    const item = items[index];
    const dur = item.to - item.from;
    const curIn = item.offset ?? 0;
    const rawIn = curIn + delta;
    const nextIn = round6(Math.max(0, rawIn));
    return {
      lane: "openfilm",
      index,
      got,
      id: item.id,
      previous: index > 0 ? items[index - 1] : null,
      in: nextIn,
      out: round6(nextIn + dur),
      next: index + 1 < items.length ? items[index + 1] : null,
      delta,
      appliedDelta: round6(nextIn - curIn),
      atLimit: nextIn <= 1e-6 || Math.abs(nextIn - rawIn) > 1e-6,
    };
  }

  throw new UsageError(`edit.slip supports lanes "sound" or "openfilm", got "${lane}"`);
};

export const resolveSpanOverwrites = (
  docName,
  existingItems,
  occupyingSpans,
  {
    defaultTrack = 0,
    adjustAudioStart = false,
    skipSet = null,
    minSeg = MIN_SEG,
  } = {},
) => {
  const trackOf = (it) => String(it?.track ?? defaultTrack);
  const overwritten = [];
  let current = [...existingItems];

  for (const occ of occupyingSpans) {
    const occTrack = trackOf(occ);
    const occFrom = round6(occ.from);
    const occTo = round6(occ.to);
    if (occTo <= occFrom + 1e-9) continue;
    const next = [];
    for (const it of current) {
      if (skipSet && skipSet.has(it)) {
        next.push(it);
        continue;
      }
      if (trackOf(it) !== occTrack || it.to <= occFrom + 1e-9 || it.from >= occTo - 1e-9) {
        next.push(it);
        continue;
      }
      const was = { from: it.from, to: it.to };
      const id = it.id ?? null;
      if (it.from >= occFrom - 1e-9 && it.to <= occTo + 1e-9) {
        overwritten.push({ doc: docName, id, was, now: null, pieces: [] });
        continue;
      }
      if (it.from < occFrom - 1e-9 && it.to > occTo + 1e-9) {
        const leftDur = round6(occFrom - it.from);
        const rightDur = round6(it.to - occTo);
        const pieces = [];
        if (leftDur >= minSeg) {
          const left = { ...structuredClone(it), to: occFrom };
          next.push(left);
          pieces.push({ id: left.id ?? null, from: left.from, to: left.to });
        }
        if (rightDur >= minSeg) {
          const right = {
            ...structuredClone(it),
            ...(it.id !== undefined ? { id: randomUUID() } : {}),
            from: occTo,
          };
          if (adjustAudioStart) {
            right.start = round6((it.start ?? 0) + (occTo - it.from) * (it.rate ?? 1));
          }
          next.push(right);
          pieces.push({ id: right.id ?? null, from: right.from, to: right.to });
        }
        overwritten.push({
          doc: docName,
          id,
          was,
          now: pieces.length === 1 ? { from: pieces[0].from, to: pieces[0].to } : null,
          pieces,
        });
        continue;
      }
      if (it.from < occFrom - 1e-9 && it.to > occFrom + 1e-9) {
        if (occFrom - it.from < minSeg) {
          overwritten.push({ doc: docName, id, was, now: null, pieces: [] });
        } else {
          const trimmed = { ...it, to: occFrom };
          next.push(trimmed);
          overwritten.push({
            doc: docName,
            id,
            was,
            now: { from: trimmed.from, to: trimmed.to },
            pieces: [{ id: trimmed.id ?? null, from: trimmed.from, to: trimmed.to }],
          });
        }
        continue;
      }
      if (it.to - occTo < minSeg) {
        overwritten.push({ doc: docName, id, was, now: null, pieces: [] });
      } else {
        const trimmed = { ...it, from: occTo };
        if (adjustAudioStart) {
          trimmed.start = round6((it.start ?? 0) + (occTo - it.from) * (it.rate ?? 1));
        }
        next.push(trimmed);
        overwritten.push({
          doc: docName,
          id,
          was,
          now: { from: trimmed.from, to: trimmed.to },
          pieces: [{ id: trimmed.id ?? null, from: trimmed.from, to: trimmed.to }],
        });
      }
    }
    current = next;
  }

  return { items: current, overwritten };
};

export const registerTimingAlgebraCommands = (registry) => {
  registry.register({
    id: "timing.inspect",
    namespace: "timing",
    summary: "Inspect timing plan, compiled segments, source/heard durations, and layerKinds",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const bundle = await ctx.loadTimingBundle();
      const clock = compileTiming(bundle.timing, bundle.duration);
      const layerClocks = Object.fromEntries(
        LINKAGE_KINDS.map((k) => [k, compileLayerTiming(bundle.timing, bundle.duration, k).duration]),
      );
      return {
        result: {
          sceneDuration: bundle.duration,
          heardDuration: clock.duration,
          layerDurations: layerClocks,
          segments: clock.segments,
          timing: bundle.timing,
        },
      };
    },
  });

  registry.register({
    id: "timing.speed.add",
    namespace: "timing",
    summary: "Add or replace a speed range or speed curve in timing.json",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      rate: { type: "number" },
      curve: { type: "array" },
      handles: { type: "array" },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const from = parseTimeValue(params.from);
      const to = parseTimeValue(params.to);
      if (to <= from) throw new UsageError("timing.speed.add requires to > from");
      if (params.rate === undefined && !params.curve) {
        throw new UsageError("timing.speed.add requires either rate or curve");
      }
      const value = params.curve
        ? { curve: params.curve, ...(params.handles ? { handles: params.handles } : {}) }
        : { rate: params.rate };
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          t.speeds = replaceSpeed(t.speeds ?? [], from, to, value);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { speeds: timing.speeds } };
    },
  });

  registry.register({
    id: "timing.speed.edit",
    namespace: "timing",
    summary: "Edit an existing speed range by index",
    effect: "write",
    params: {
      index: { type: "number", required: true },
      from: { type: "time" },
      to: { type: "time" },
      rate: { type: "number" },
      curve: { type: "array" },
      handles: { type: "array" },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.speeds ?? [];
          if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
            throw new OpError(`Speed index ${params.index} out of bounds`, "NOT_FOUND");
          }
          const cur = arr[params.index];
          const from = params.from !== undefined ? parseTimeValue(params.from) : cur.from;
          const to = params.to !== undefined ? parseTimeValue(params.to) : cur.to;
          const next = {
            ...cur,
            from,
            to,
            ...(params.rate !== undefined ? { rate: params.rate } : {}),
            ...(params.curve !== undefined ? { curve: params.curve } : {}),
            ...(params.handles !== undefined ? { handles: params.handles } : {}),
          };
          if (params.rate !== undefined) {
            delete next.curve;
            delete next.handles;
          } else if (params.curve !== undefined) {
            delete next.rate;
          }
          arr[params.index] = next;
          t.speeds = arr.sort((a, b) => a.from - b.from);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { speeds: timing.speeds } };
    },
  });

  registry.register({
    id: "timing.speed.remove",
    namespace: "timing",
    summary: "Remove a speed range by index or [from, to] overlap",
    effect: "write",
    rangePair: true,
    params: {
      index: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing, out } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.speeds ?? [];
          if (params.index !== undefined) {
            if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
              throw new OpError(`Speed index ${params.index} out of bounds`, "NOT_FOUND");
            }
            arr.splice(params.index, 1);
            t.speeds = arr;
            return { removed: 1 };
          }
          if (params.from !== undefined && params.to !== undefined) {
            const from = parseTimeValue(params.from);
            const to = parseTimeValue(params.to);
            const before = arr.length;
            t.speeds = replaceSpeed(arr, from, to, { rate: 1 });
            return { removed: before - t.speeds.length };
          }
          throw new UsageError("Specify index or both from & to");
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { ...out, speeds: timing.speeds } };
    },
  });

  registry.register({
    id: "timing.freeze.add",
    namespace: "timing",
    summary: "Add a freeze frame hold to timing.json",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      duration: { type: "number", required: true },
      frame: { type: "number" },
      padBefore: { type: "number" },
      padAfter: { type: "number" },
      blank: { type: "boolean" },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const at = parseTimeValue(params.at);
      if (!(params.duration > 0)) throw new UsageError("Freeze duration must be > 0");
      const entry = {
        at,
        duration: params.duration,
        ...(params.frame !== undefined ? { frame: params.frame } : {}),
        ...(params.padBefore !== undefined ? { padBefore: params.padBefore } : {}),
        ...(params.padAfter !== undefined ? { padAfter: params.padAfter } : {}),
        ...(params.blank !== undefined ? { blank: params.blank } : {}),
      };
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          t.freezes = [...(t.freezes ?? []), entry].sort((a, b) => a.at - b.at);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { freezes: timing.freezes } };
    },
  });

  registry.register({
    id: "timing.freeze.edit",
    namespace: "timing",
    summary: "Edit a freeze frame by index",
    effect: "write",
    params: {
      index: { type: "number", required: true },
      at: { type: "time" },
      duration: { type: "number" },
      frame: { type: "number" },
      padBefore: { type: "number" },
      padAfter: { type: "number" },
      blank: { type: "boolean" },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.freezes ?? [];
          if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
            throw new OpError(`Freeze index ${params.index} out of bounds`, "NOT_FOUND");
          }
          arr[params.index] = {
            ...arr[params.index],
            ...(params.at !== undefined ? { at: parseTimeValue(params.at) } : {}),
            ...(params.duration !== undefined ? { duration: params.duration } : {}),
            ...(params.frame !== undefined ? { frame: params.frame } : {}),
            ...(params.padBefore !== undefined ? { padBefore: params.padBefore } : {}),
            ...(params.padAfter !== undefined ? { padAfter: params.padAfter } : {}),
            ...(params.blank !== undefined ? { blank: params.blank } : {}),
          };
          t.freezes = arr;
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { freezes: timing.freezes } };
    },
  });

  registry.register({
    id: "timing.freeze.remove",
    namespace: "timing",
    summary: "Remove a freeze frame by index or time at",
    effect: "write",
    params: {
      index: { type: "number" },
      at: { type: "time" },
      ripple: { type: "boolean", default: true },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.freezes ?? [];
          let idx = params.index;
          if (idx === undefined && params.at !== undefined) {
            const target = parseTimeValue(params.at);
            idx = arr.findIndex((f) => Math.abs(f.at - target) < 1e-4);
          }
          if (idx === undefined || idx < 0 || idx >= arr.length) {
            throw new OpError("Freeze frame not found", "NOT_FOUND");
          }
          deleteFreeze(t, idx, params.ripple);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { freezes: timing.freezes } };
    },
  });

  registry.register({
    id: "timing.cut.add",
    namespace: "timing",
    summary: "Add a time cut range [from, to] in timing.json",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const from = parseTimeValue(params.from);
      const to = parseTimeValue(params.to);
      if (to <= from) throw new UsageError("timing.cut.add requires to > from");
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          t.cuts = joinRanges([...(t.cuts ?? []), { from, to }]);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { cuts: timing.cuts } };
    },
  });

  registry.register({
    id: "timing.cut.remove",
    namespace: "timing",
    summary: "Remove a time cut by index",
    effect: "write",
    params: {
      index: { type: "number", required: true },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.cuts ?? [];
          if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
            throw new OpError(`Cut index ${params.index} out of bounds`, "NOT_FOUND");
          }
          arr.splice(params.index, 1);
          t.cuts = arr;
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { cuts: timing.cuts } };
    },
  });

  registry.register({
    id: "timing.gap.add",
    namespace: "timing",
    summary: "Add a blank gap range [from, to] in timing.json",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const from = parseTimeValue(params.from);
      const to = parseTimeValue(params.to);
      if (to <= from) throw new UsageError("timing.gap.add requires to > from");
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          t.gaps = joinRanges([...(t.gaps ?? []), { from, to }]);
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { gaps: timing.gaps } };
    },
  });

  registry.register({
    id: "timing.gap.remove",
    namespace: "timing",
    summary: "Remove a gap range by index",
    effect: "write",
    params: {
      index: { type: "number", required: true },
      linkLayers: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.gaps ?? [];
          if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
            throw new OpError(`Gap index ${params.index} out of bounds`, "NOT_FOUND");
          }
          arr.splice(params.index, 1);
          t.gaps = arr;
        },
        { linkLayers: params.linkLayers },
      );
      return { changed: ["timing"], result: { gaps: timing.gaps } };
    },
  });

  registry.register({
    id: "timing.velocity.add",
    namespace: "timing",
    summary: "Add a beat-synced velocity ramp in timing.json",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      music: { type: "string", required: true },
      musicAt: { type: "time" },
      beats: { type: "array", required: true },
      effect: { type: "string", required: true },
      frequency: { type: "number", enum: [1, 2], default: 1 },
      speed: { type: "string", enum: ["normal", "fast", "veryFast"], default: "normal" },
      intensity: { type: "number", default: 60 },
      enabled: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      const from = parseTimeValue(params.from);
      const to = parseTimeValue(params.to);
      if (to <= from) throw new UsageError("timing.velocity.add requires to > from");
      const entry = {
        from,
        to,
        music: params.music,
        ...(params.musicAt !== undefined ? { musicAt: parseTimeValue(params.musicAt) } : {}),
        beats: params.beats,
        effect: params.effect,
        frequency: params.frequency,
        speed: params.speed,
        intensity: params.intensity,
        enabled: params.enabled,
      };
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          t.velocity = [...(t.velocity ?? []), entry].sort((a, b) => a.from - b.from);
        },
        { linkLayers: false },
      );
      return { changed: ["timing"], result: { velocity: timing.velocity } };
    },
  });

  registry.register({
    id: "timing.velocity.remove",
    namespace: "timing",
    summary: "Remove a velocity entry by index",
    effect: "write",
    params: {
      index: { type: "number", required: true },
    },
    async run(params, ctx) {
      const { timing } = await withTimingMutation(
        ctx,
        (t) => {
          const arr = t.velocity ?? [];
          if (!Number.isInteger(params.index) || params.index < 0 || params.index >= arr.length) {
            throw new OpError(`Velocity index ${params.index} out of bounds`, "NOT_FOUND");
          }
          arr.splice(params.index, 1);
          t.velocity = arr;
        },
        { linkLayers: false },
      );
      return { changed: ["timing"], result: { velocity: timing.velocity } };
    },
  });

  registry.register({
    id: "timing.clock.map",
    namespace: "timing",
    summary: "Convert a timestamp across voice, scene, heard, and camera clocks",
    effect: "read",
    params: {
      t: { type: "time", required: true },
      fromClock: { type: "string", enum: ["voice", "scene", "heard", "output", "camera"], default: "scene" },
    },
    async run(params, ctx) {
      const bundle = await ctx.loadTimingBundle();
      const voiceWarp = bundle.edit.voice?.warp ?? [];
      const pictureClock = compileTiming(bundle.timing, bundle.duration);
      const warpedShots = bundle.shots.map((s) => ({ ...s, t: warp(voiceWarp, s.t ?? 0, 0, 1) }));
      const cameraClock = compileCameraClock(pictureClock, warpedShots);
      const scene = await ctx.resolveTime(params.t, params.fromClock);
      return {
        result: {
          scene,
          voice: warp(voiceWarp, scene, 1, 0),
          heard: pictureClock.outputAt(scene),
          camera: cameraClock.outputAt(scene),
        },
      };
    },
  });

  registry.register({
    id: "timing.layer.set",
    namespace: "timing",
    summary: "Configure or reset layerKinds.{text,overlays,adjustment,audio,sfx,voice} timebase",
    effect: "write",
    params: {
      kind: { type: "string", enum: LINKAGE_KINDS, required: true },
      base: { type: "object" },
      changes: { type: "array" },
      reset: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("timing");
      const timing = structuredClone(got.data ?? {});
      timing.layerKinds ??= {};
      if (params.reset) {
        delete timing.layerKinds[params.kind];
        if (!Object.keys(timing.layerKinds).length) delete timing.layerKinds;
      } else {
        timing.layerKinds[params.kind] = {
          base: params.base ?? timingPlan(timing),
          changes: params.changes ?? [],
        };
      }
      await ctx.write("timing", got.version, timing);
      return { changed: ["timing"], result: { kind: params.kind, layerKinds: timing.layerKinds ?? {} } };
    },
  });

  registry.register({
    id: "edit.rippleShift",
    namespace: "edit",
    summary: "Shift downstream items at >= at by delta seconds across target lanes",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      delta: { type: "number", required: true },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const at = await ctx.resolveTime(params.at, params.clock);
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      const shiftedCounts = {};
      const changed = [];
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const res = applyRippleToDoc(lane, got.data, at, params.delta);
        if (res.shifted > 0) {
          await ctx.write(lane, got.version, res.data);
          changed.push(lane);
          shiftedCounts[lane] = res.shifted;
        }
      }
      return { changed, result: { at, delta: params.delta, lanes, shiftedCounts } };
    },
  });

  registry.register({
    id: "edit.closeGap",
    namespace: "edit",
    summary: "Detect and close a gap on target lanes by rippling downstream items left",
    effect: "write",
    rangePair: true,
    params: {
      at: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      let gap = null;
      if (params.from !== undefined && params.to !== undefined) {
        gap = {
          from: await ctx.resolveTime(params.from, params.clock),
          to: await ctx.resolveTime(params.to, params.clock),
        };
      } else {
        const targetAt =
          params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
        const spans = [];
        for (const lane of lanes) {
          const got = await ctx.read(lane).catch(() => null);
          if (!got?.exists) continue;
          if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
            for (const it of got.data.items ?? []) spans.push({ from: it.from, to: it.to });
          } else if (lane === "sound") {
            for (const b of got.data.beds ?? []) spans.push({ from: b.from, to: b.to });
          }
        }
        const gaps = findGapsInSpans(spans);
        gap =
          targetAt !== undefined
            ? gaps.find((g) => targetAt >= g.from - 1e-6 && targetAt <= g.to + 1e-6)
            : gaps[0];
      }

      if (!gap || gap.to <= gap.from) {
        return { changed: [], result: { closed: null, lanes }, warnings: ["No gap found to close"] };
      }

      const delta = -(gap.to - gap.from);
      const changed = [];
      const shiftedCounts = {};
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const res = applyRippleToDoc(lane, got.data, gap.to, delta);
        if (res.shifted > 0) {
          await ctx.write(lane, got.version, res.data);
          changed.push(lane);
          shiftedCounts[lane] = res.shifted;
        }
      }
      return {
        changed,
        result: {
          closed: { from: gap.from, to: gap.to, duration: round6(-delta) },
          lanes,
          shiftedCounts,
        },
      };
    },
  });

  registry.register({
    id: "edit.lift",
    namespace: "edit",
    summary: "Clear items in [from, to) across target lanes leaving a gap",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const from = await ctx.resolveTime(params.from, params.clock);
      const to = await ctx.resolveTime(params.to, params.clock);
      if (to <= from) throw new UsageError("edit.lift requires to > from");
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      const changed = [];
      let removed = 0;
      let trimmed = 0;
      let split = 0;
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const res = applyLiftToDoc(lane, got.data, from, to);
        removed += res.removed;
        trimmed += res.trimmed;
        split += res.split;
        if (res.removed || res.trimmed || res.split) {
          await ctx.write(lane, got.version, res.data);
          changed.push(lane);
        }
      }
      return { changed, result: { from, to, lanes, removed, trimmed, split } };
    },
  });

  registry.register({
    id: "edit.extract",
    namespace: "edit",
    summary: "Remove items in [from, to) across target lanes and ripple downstream back",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const from = await ctx.resolveTime(params.from, params.clock);
      const to = await ctx.resolveTime(params.to, params.clock);
      if (to <= from) throw new UsageError("edit.extract requires to > from");
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      const delta = -(to - from);
      const changed = [];
      const shiftedCounts = {};
      let removed = 0;
      let trimmed = 0;
      let split = 0;
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const lifted = applyLiftToDoc(lane, got.data, from, to);
        const rippled = applyRippleToDoc(lane, lifted.data, to, delta);
        removed += lifted.removed;
        trimmed += lifted.trimmed;
        split += lifted.split;
        if (rippled.shifted) shiftedCounts[lane] = rippled.shifted;
        if (lifted.removed || lifted.trimmed || lifted.split || rippled.shifted) {
          await ctx.write(lane, got.version, rippled.data);
          changed.push(lane);
        }
      }
      return {
        changed,
        result: { from, to, duration: to - from, lanes, removed, trimmed, split, shiftedCounts },
      };
    },
  });

  registry.register({
    id: "edit.razor",
    namespace: "edit",
    summary: "Split items spanning time at across target lanes",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      const explicitCam =
        Array.isArray(params.lanes)
          ? params.lanes.includes("cam")
          : params.lanes === "cam" || params.lanes === "all";
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      const changed = [];
      const createdIds = [];
      let splitCount = 0;

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        if (lane === "shots") {
          const rows = sortShots(structuredClone(got.data ?? []));
          const pIdx = rows.findIndex((s, i) => at > s.t + 1e-6 && at < (rows[i + 1]?.t ?? Infinity) - 1e-6);
          if (pIdx >= 0) {
            const parent = rows[pIdx];
            const id = randomUUID();
            const splitShot = {
              id,
              t: at,
              ...(parent.name ? { name: `${parent.name} (2)` } : {}),
              ...(parent.stageId !== undefined ? { stageId: parent.stageId } : {}),
              ...(parent.cameraClock ? { cameraClock: parent.cameraClock } : {}),
              ...(parent.camera !== undefined ? { camera: structuredClone(parent.camera) } : {}),
              ...(parent.adjust !== undefined ? { adjust: structuredClone(parent.adjust) } : {}),
              ...(parent.optics !== undefined ? { optics: structuredClone(parent.optics) } : {}),
              ...(parent.shutter !== undefined ? { shutter: structuredClone(parent.shutter) } : {}),
            };
            if (Array.isArray(parent.hits)) {
              const stay = [];
              const move = [];
              for (const h of parent.hits) {
                if (h.t >= at - 1e-9) move.push(h);
                else stay.push(h);
              }
              parent.hits = stay;
              if (move.length) splitShot.hits = move;
            }
            createdIds.push(id);
            splitCount++;
            await ctx.write("shots", got.version, sortShots([...rows, splitShot]));
            changed.push("shots");
          }
          continue;
        }
        if (lane === "cam" && explicitCam) {
          const rows = sortCamKeys(got.data ?? []);
          if (!rows.some((k) => Math.abs(k.t - at) < 1e-4) && at > rows[0]?.t && at < rows.at(-1)?.t) {
            const pose = sampleCamPoseHelper(rows, at);
            if (pose) {
              const id = randomUUID();
              createdIds.push(id);
              splitCount++;
              await ctx.write("cam", got.version, sortCamKeys([...rows, { id, t: at, p: pose.p, l: pose.l, ...(pose.fov !== undefined ? { fov: pose.fov } : {}) }]));
              changed.push("cam");
            }
          }
          continue;
        }
        if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
          let laneSplit = 0;
          const nextItems = (got.data.items ?? []).flatMap((it) => {
            if (at > it.from + 1e-6 && at < it.to - 1e-6) {
              laneSplit++;
              splitCount++;
              const rightId = it.id !== undefined || lane !== "text" ? randomUUID() : undefined;
              if (rightId) createdIds.push(rightId);
              return [
                { ...structuredClone(it), to: at },
                { ...structuredClone(it), ...(rightId ? { id: rightId } : {}), from: at },
              ];
            }
            return [it];
          });
          if (laneSplit) {
            await ctx.write(lane, got.version, { ...got.data, items: nextItems });
            changed.push(lane);
          }
          continue;
        }
        if (lane === "sound") {
          let laneSplit = 0;
          const nextBeds = (got.data.beds ?? []).flatMap((b) => {
            if (at > b.from + 1e-6 && at < b.to - 1e-6) {
              laneSplit++;
              splitCount++;
              const rightId = b.id !== undefined ? randomUUID() : undefined;
              if (rightId) createdIds.push(rightId);
              const left = { ...structuredClone(b), to: at, fadeOut: 0 };
              const right = {
                ...structuredClone(b),
                ...(rightId ? { id: rightId } : {}),
                from: at,
                fadeIn: 0,
                start: round6((b.start ?? 0) + (at - b.from)),
              };
              return [left, right];
            }
            return [b];
          });
          if (laneSplit) {
            await ctx.write("sound", got.version, { ...got.data, beds: nextBeds });
            changed.push("sound");
          }
          continue;
        }
        if (lane === "markers") {
          const items = Array.isArray(got.data.items) ? got.data.items : Array.isArray(got.data) ? got.data : [];
          let laneSplit = 0;
          const nextItems = items.flatMap((m) => {
            const mf = m.from ?? m.t;
            const mt = m.to ?? (m.duration !== undefined ? mf + m.duration : undefined);
            if (mt !== undefined && at > mf + 1e-6 && at < mt - 1e-6) {
              laneSplit++;
              splitCount++;
              const id = randomUUID();
              createdIds.push(id);
              const left = m.from !== undefined ? { ...m, to: at } : { ...m, duration: round6(at - mf) };
              const right =
                m.from !== undefined
                  ? { ...m, id, from: at, to: mt }
                  : { ...m, id, t: at, duration: round6(mt - at) };
              return [left, right];
            }
            return [m];
          });
          if (laneSplit) {
            await ctx.write("markers", got.version, Array.isArray(got.data) ? nextItems : { ...got.data, items: nextItems });
            changed.push("markers");
          }
        }
      }

      return { changed, result: { at, lanes, splitCount, createdIds } };
    },
  });

  registry.register({
    id: "edit.slipPreview",
    namespace: "edit",
    summary: "Dry-run slip oracle returning { previous, in, out, next, delta, atLimit } without mutating",
    effect: "read",
    params: {
      lane: { type: "string", default: "sound" },
      list: { type: "string", enum: ["beds", "sfx"] },
      id: { type: "string" },
      index: { type: "number" },
      delta: { type: "number", required: true },
      sourceDuration: { type: "number" },
    },
    async run(params, ctx) {
      const oracle = await computeSlipOracle(params, ctx);
      const { got: _got, ...out } = oracle;
      return { changed: [], result: out };
    },
  });

  registry.register({
    id: "edit.slip",
    namespace: "edit",
    summary: "Slip media in/out offset inside a fixed timeline clip slot",
    effect: "write",
    params: {
      lane: { type: "string", default: "sound" },
      list: { type: "string", enum: ["beds", "sfx"] },
      id: { type: "string" },
      index: { type: "number" },
      delta: { type: "number", required: true },
      sourceDuration: { type: "number" },
    },
    async run(params, ctx) {
      const oracle = await computeSlipOracle(params, ctx);
      const data = structuredClone(oracle.got.data);
      if (oracle.lane === "sound") {
        data[oracle.list][oracle.index] = {
          ...data[oracle.list][oracle.index],
          start: oracle.in,
        };
        await ctx.write("sound", oracle.got.version, data);
      } else {
        data.items[oracle.index] = {
          ...data.items[oracle.index],
          offset: oracle.in,
        };
        await ctx.write("openfilm", oracle.got.version, data);
      }
      const { got: _got, ...out } = oracle;
      return { changed: [oracle.lane], result: out };
    },
  });

  registry.register({
    id: "edit.slide",
    namespace: "edit",
    summary: "Slide an item or shot in time while adjusting adjacent neighbors to keep total duration",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      delta: { type: "number", required: true },
    },
    async run(params, ctx) {
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const got = await ctx.readOrDefault(lane);
      const delta = params.delta;
      if (lane === "shots") {
        const rows = sortShots(structuredClone(got.data ?? []));
        const idx =
          params.id !== undefined ? rows.findIndex((s) => s.id === params.id) : (params.index ?? -1);
        if (idx <= 0 || idx >= rows.length - 1) {
          throw new UsageError("edit.slide on shots requires an interior shot index (1..n-2)");
        }
        const lo = rows[idx - 1].t + MIN_SEG - rows[idx].t;
        const hi = rows[idx + 2] ? rows[idx + 2].t - MIN_SEG - rows[idx + 1].t : Infinity;
        const applied = round6(Math.max(lo, Math.min(hi, delta)));
        const oldStart = rows[idx].t;
        const oldEnd = rows[idx + 1].t;
        rows[idx].t = round6(rows[idx].t + applied);
        rows[idx + 1].t = round6(rows[idx + 1].t + applied);
        const overwritten = [];
        if (applied < 0) {
          const prev = rows[idx - 1];
          overwritten.push({
            doc: "shots",
            id: prev.id ?? null,
            was: { from: prev.t, to: oldStart },
            now: { from: prev.t, to: rows[idx].t },
            pieces: [{ id: prev.id ?? null, from: prev.t, to: rows[idx].t }],
          });
        } else if (applied > 0) {
          const next = rows[idx + 1];
          const nextEnd = rows[idx + 2]?.t ?? null;
          overwritten.push({
            doc: "shots",
            id: next.id ?? null,
            was: { from: oldEnd, to: nextEnd },
            now: { from: next.t, to: nextEnd },
            pieces: [{ id: next.id ?? null, from: next.t, to: nextEnd }],
          });
        }
        await ctx.write("shots", got.version, rows);
        return {
          changed: ["shots"],
          result: { index: idx, appliedDelta: applied, atLimit: applied !== delta, overwritten },
        };
      }
      if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "sound") {
        const items = structuredClone(lane === "sound" ? (got.data.beds ?? []) : (got.data.items ?? []));
        const idx =
          params.id !== undefined ? items.findIndex((it) => it.id === params.id) : (params.index ?? -1);
        if (idx < 0 || !items[idx]) throw new OpError("Item not found for edit.slide", "NOT_FOUND");
        const cur = items[idx];
        const trackOf = (it) => it.track ?? (lane === "sound" ? "" : 0);
        const sameTrack = items
          .filter((it) => trackOf(it) === trackOf(cur))
          .sort((a, b) => a.from - b.from || a.to - b.to);
        const pos = sameTrack.indexOf(cur);
        const prev = pos > 0 ? sameTrack[pos - 1] : null;
        const next = pos + 1 < sameTrack.length ? sameTrack[pos + 1] : null;
        const prevAdjacent = prev && Math.abs(prev.to - cur.from) < 1e-4;
        const nextAdjacent = next && Math.abs(next.from - cur.to) < 1e-4;
        const lo = prev
          ? prevAdjacent
            ? prev.from + MIN_SEG - cur.from
            : prev.to - cur.from
          : -cur.from;
        const hi = next
          ? nextAdjacent
            ? next.to - MIN_SEG - cur.to
            : next.from - cur.to
          : Infinity;
        const applied = lo > hi ? 0 : round6(Math.max(lo, Math.min(hi, delta)));
        const prevOldTo = prev?.to;
        const nextOldFrom = next?.from;
        cur.from = round6(cur.from + applied);
        cur.to = round6(cur.to + applied);
        const overwritten = [];
        if (prevAdjacent) {
          prev.to = cur.from;
          if (applied < 0) {
            overwritten.push({
              doc: lane,
              id: prev.id ?? null,
              was: { from: prev.from, to: prevOldTo },
              now: { from: prev.from, to: prev.to },
              pieces: [{ id: prev.id ?? null, from: prev.from, to: prev.to }],
            });
          }
        }
        if (nextAdjacent) {
          next.from = cur.to;
          if (applied > 0) {
            overwritten.push({
              doc: lane,
              id: next.id ?? null,
              was: { from: nextOldFrom, to: next.to },
              now: { from: next.from, to: next.to },
              pieces: [{ id: next.id ?? null, from: next.from, to: next.to }],
            });
          }
        }
        const nextDoc = lane === "sound" ? { ...got.data, beds: items } : { ...got.data, items };
        await ctx.write(lane, got.version, nextDoc);
        return {
          changed: [lane],
          result: { index: idx, appliedDelta: applied, atLimit: applied !== delta, overwritten },
        };
      }
      throw new UsageError(`edit.slide not supported on lane "${lane}"`);
    },
  });

  registry.register({
    id: "edit.roll",
    namespace: "edit",
    summary: "Roll an edit boundary between two adjacent items by delta seconds",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      index: { type: "number" },
      at: { type: "time" },
      delta: { type: "number", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const got = await ctx.readOrDefault(lane);
      const delta = params.delta;
      if (lane === "shots") {
        const rows = sortShots(structuredClone(got.data ?? []));
        let idx = params.index;
        if (idx === undefined && params.at !== undefined) {
          const at = await ctx.resolveTime(params.at, params.clock);
          idx = rows.findIndex((s) => Math.abs(s.t - at) < 0.1);
        }
        if (idx === undefined || idx <= 0 || idx >= rows.length) {
          throw new UsageError("edit.roll on shots requires an interior boundary shot index >= 1");
        }
        const minT = rows[idx - 1].t + MIN_SEG;
        const maxT = rows[idx + 1] ? rows[idx + 1].t - MIN_SEG : Infinity;
        const oldT = rows[idx].t;
        const nextT = round6(Math.max(minT, Math.min(maxT, oldT + delta)));
        const applied = round6(nextT - oldT);
        rows[idx].t = nextT;
        const overwritten = [];
        if (applied < 0) {
          const prev = rows[idx - 1];
          overwritten.push({
            doc: "shots",
            id: prev.id ?? null,
            was: { from: prev.t, to: oldT },
            now: { from: prev.t, to: nextT },
            pieces: [{ id: prev.id ?? null, from: prev.t, to: nextT }],
          });
        } else if (applied > 0) {
          const cur = rows[idx];
          const curEnd = rows[idx + 1]?.t ?? null;
          overwritten.push({
            doc: "shots",
            id: cur.id ?? null,
            was: { from: oldT, to: curEnd },
            now: { from: nextT, to: curEnd },
            pieces: [{ id: cur.id ?? null, from: nextT, to: curEnd }],
          });
        }
        await ctx.write("shots", got.version, rows);
        return {
          changed: ["shots"],
          result: { index: idx, t: nextT, appliedDelta: applied, overwritten },
        };
      }
      if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "sound") {
        const items = structuredClone(lane === "sound" ? (got.data.beds ?? []) : (got.data.items ?? []));
        const trackOf = (it) => it.track ?? (lane === "sound" ? "" : 0);
        let left = null;
        let right = null;
        if (params.index !== undefined) {
          left = items[params.index] ?? null;
          if (left) {
            const sameTrack = items
              .filter((it) => trackOf(it) === trackOf(left))
              .sort((a, b) => a.from - b.from || a.to - b.to);
            const pos = sameTrack.indexOf(left);
            right = pos >= 0 && pos + 1 < sameTrack.length ? sameTrack[pos + 1] : null;
          }
        } else if (params.at !== undefined) {
          const at = await ctx.resolveTime(params.at, params.clock);
          const sorted = [...items].sort((a, b) => a.from - b.from || a.to - b.to);
          for (const candidate of sorted) {
            if (Math.abs(candidate.to - at) >= 0.1) continue;
            const sameTrack = sorted.filter((it) => trackOf(it) === trackOf(candidate));
            const pos = sameTrack.indexOf(candidate);
            if (pos >= 0 && sameTrack[pos + 1]) {
              left = candidate;
              right = sameTrack[pos + 1];
              break;
            }
          }
        }
        if (!left || !right) {
          throw new OpError("Adjacent items not found at edit point for edit.roll", "NOT_FOUND");
        }
        const minBoundary = left.from + MIN_SEG;
        const maxBoundary = right.to - MIN_SEG;
        const oldBoundary = left.to;
        const oldRightFrom = right.from;
        const boundary =
          minBoundary > maxBoundary
            ? left.to
            : round6(Math.max(minBoundary, Math.min(maxBoundary, left.to + delta)));
        const applied = round6(boundary - oldBoundary);
        left.to = boundary;
        right.from = boundary;
        if (lane === "sound") right.start = Math.max(0, round6((right.start ?? 0) + applied));
        const overwritten = [];
        if (applied < 0) {
          overwritten.push({
            doc: lane,
            id: left.id ?? null,
            was: { from: left.from, to: oldBoundary },
            now: { from: left.from, to: boundary },
            pieces: [{ id: left.id ?? null, from: left.from, to: boundary }],
          });
        } else if (applied > 0) {
          overwritten.push({
            doc: lane,
            id: right.id ?? null,
            was: { from: oldRightFrom, to: right.to },
            now: { from: boundary, to: right.to },
            pieces: [{ id: right.id ?? null, from: boundary, to: right.to }],
          });
        }
        const nextDoc = lane === "sound" ? { ...got.data, beds: items } : { ...got.data, items };
        await ctx.write(lane, got.version, nextDoc);
        return {
          changed: [lane],
          result: { leftIndex: items.indexOf(left), boundary, appliedDelta: applied, overwritten },
        };
      }
      throw new UsageError(`edit.roll not supported on lane "${lane}"`);
    },
  });

  registry.register({
    id: "edit.duplicate",
    namespace: "edit",
    summary: "Duplicate item(s) with fresh UUIDs at a target time or offset",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      to: { type: "time" },
      offset: { type: "number" },
      count: { type: "number", default: 1 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const count = Math.trunc(params.count ?? 1);
      if (count < 1 || count > 100) throw new UsageError("count must be 1..100");
      const got = await ctx.readOrDefault(lane);
      const createdIds = [];
      const toTime = params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : undefined;

      if (lane === "cam") {
        const rows = structuredClone(got.data ?? []);
        const idx = params.id !== undefined ? rows.findIndex((k) => k.id === params.id) : (params.index ?? -1);
        if (idx < 0 || !rows[idx]) throw new OpError("Cam key not found", "NOT_FOUND");
        const src = rows[idx];
        const step = params.offset ?? 1;
        for (let c = 0; c < count; c++) {
          const copy = structuredClone(src);
          copy.id = randomUUID();
          delete copy.tailId;
          delete copy.keepTailOnMerge;
          copy.t = round6((toTime ?? src.t + step) + c * step);
          createdIds.push(copy.id);
          rows.push(copy);
        }
        await ctx.write("cam", got.version, sortCamKeys(rows));
        return { changed: ["cam"], result: { createdIds } };
      }

      if (lane === "shots") {
        const rows = structuredClone(got.data ?? []);
        const idx = params.id !== undefined ? rows.findIndex((s) => s.id === params.id) : (params.index ?? -1);
        if (idx < 0 || !rows[idx]) throw new OpError("Shot not found", "NOT_FOUND");
        const src = rows[idx];
        const step = params.offset ?? ((rows[idx + 1]?.t ?? src.t + 2) - src.t);
        for (let c = 0; c < count; c++) {
          const copy = structuredClone(src);
          copy.id = randomUUID();
          copy.t = round6((toTime ?? src.t + step) + c * step);
          createdIds.push(copy.id);
          rows.push(copy);
        }
        await ctx.write("shots", got.version, sortShots(rows));
        return { changed: ["shots"], result: { createdIds } };
      }

      if (lane === "lights") {
        const keys = structuredClone(Array.isArray(got.data) ? got.data : (got.data.keys ?? []));
        const idx = params.id !== undefined ? keys.findIndex((k) => k.id === params.id) : (params.index ?? -1);
        if (idx < 0 || !keys[idx]) throw new OpError("Light key not found", "NOT_FOUND");
        const src = keys[idx];
        const step = params.offset ?? 1;
        for (let c = 0; c < count; c++) {
          const copy = structuredClone(src);
          copy.id = randomUUID();
          if (Array.isArray(copy.practicals)) {
            copy.practicals = copy.practicals.map((p) => ({ ...p, id: randomUUID() }));
          }
          copy.t = round6((toTime ?? src.t + step) + c * step);
          createdIds.push(copy.id);
          keys.push(copy);
        }
        keys.sort((a, b) => a.t - b.t);
        await ctx.write("lights", got.version, Array.isArray(got.data) ? keys : { ...got.data, keys });
        return { changed: ["lights"], result: { createdIds } };
      }

      if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "markers") {
        const items = structuredClone(Array.isArray(got.data) ? got.data : (got.data.items ?? []));
        const idx = params.id !== undefined ? items.findIndex((it) => it.id === params.id) : (params.index ?? -1);
        if (idx < 0 || !items[idx]) throw new OpError("Item not found", "NOT_FOUND");
        const src = items[idx];
        const hasSpan = src.from !== undefined && src.to !== undefined;
        const dur = hasSpan ? src.to - src.from : (src.duration ?? 0);
        const step = params.offset ?? (dur || 1);
        for (let c = 0; c < count; c++) {
          const copy = structuredClone(src);
          copy.id = randomUUID();
          createdIds.push(copy.id);
          if (hasSpan) {
            const nf = round6((toTime ?? src.to) + c * step);
            copy.from = nf;
            copy.to = round6(nf + dur);
          } else {
            copy.t = round6((toTime ?? src.t + step) + c * step);
          }
          items.push(copy);
        }
        const nextDoc = Array.isArray(got.data) ? items : { ...got.data, items };
        await ctx.write(lane, got.version, nextDoc);
        return { changed: [lane], result: { createdIds } };
      }

      if (lane === "sound") {
        const data = structuredClone(got.data);
        const found = findSoundClip(data, params);
        if (!found) throw new OpError("Sound clip not found", "NOT_FOUND");
        const arr = data[found.list];
        const src = found.clip;
        const isBed = found.list === "beds";
        const dur = isBed ? src.to - src.from : (src.length ?? 1);
        const step = params.offset ?? dur;
        for (let c = 0; c < count; c++) {
          const copy = structuredClone(src);
          copy.id = randomUUID();
          createdIds.push(copy.id);
          if (isBed) {
            const nf = round6((toTime ?? src.to) + c * step);
            copy.from = nf;
            copy.to = round6(nf + dur);
          } else {
            copy.at = round6((toTime ?? src.at + step) + c * step);
          }
          arr.push(copy);
        }
        await ctx.write("sound", got.version, data);
        return { changed: ["sound"], result: { createdIds } };
      }

      throw new UsageError(`edit.duplicate not supported on lane "${lane}"`);
    },
  });

  registry.register({
    id: "edit.pasteAttributes",
    namespace: "edit",
    summary: "Copy style/grade/optics/ease/effects attributes from one item to target items in the same lane",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      fromId: { type: "string" },
      fromIndex: { type: "number" },
      toIds: { type: "array" },
      toIndices: { type: "array" },
      attributes: { type: "array" },
    },
    async run(params, ctx) {
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const defaultKeys = PASTE_ATTR_KEYS[lane];
      if (!defaultKeys) {
        throw new UsageError(`edit.pasteAttributes does not support lane "${lane}"`);
      }
      const attrs = Array.isArray(params.attributes) ? params.attributes : defaultKeys;
      const got = await ctx.readOrDefault(lane);
      const getArray = (doc) =>
        lane === "lights"
          ? Array.isArray(doc)
            ? doc
            : (doc.keys ?? [])
          : lane === "text" || lane === "adjustment"
            ? (doc.items ?? [])
            : lane === "sound"
              ? (doc.beds ?? [])
              : Array.isArray(doc)
                ? doc
                : [];
      const data = structuredClone(got.data);
      const arr = getArray(data);
      const srcIdx =
        params.fromId !== undefined
          ? arr.findIndex((it) => it.id === params.fromId)
          : (params.fromIndex ?? -1);
      if (srcIdx < 0 || !arr[srcIdx]) {
        throw new OpError("Source item not found for edit.pasteAttributes", "NOT_FOUND");
      }
      const src = arr[srcIdx];
      const toIdSet = Array.isArray(params.toIds) ? new Set(params.toIds) : null;
      const toIdxSet = Array.isArray(params.toIndices) ? new Set(params.toIndices) : null;
      if (!toIdSet && !toIdxSet) {
        throw new UsageError("Specify toIds or toIndices");
      }
      let updated = 0;
      for (let i = 0; i < arr.length; i++) {
        if (i === srcIdx) continue;
        const match = (toIdSet && toIdSet.has(arr[i].id)) || (toIdxSet && toIdxSet.has(i));
        if (!match) continue;
        for (const k of attrs) {
          if (src[k] !== undefined) arr[i][k] = structuredClone(src[k]);
        }
        updated++;
      }
      await ctx.write(lane, got.version, data);
      return { changed: updated ? [lane] : [], result: { lane, updated, attributes: attrs } };
    },
  });
};
