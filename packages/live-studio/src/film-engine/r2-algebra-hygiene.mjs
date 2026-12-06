import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

import { DEFAULT_TEXT_PRESET, PRESET_LOCKED_STYLE_KEYS } from "film-stage/titles-catalog";

import { sizeOf } from "../frame.ts";
import { equalJson } from "../merge-edits.mjs";
import { atomicWriteJsonSync, atomicWriteSync, withFileLockSync } from "../safe-fs.mjs";
import { replaceSpeed } from "../timing.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { assertSafeJsonValue, isPlainObject, OpError, stripBom, UsageError } from "./args.mjs";
import { sampleCamPoseHelper, sortCamKeys, sortShots } from "./cam-shots.mjs";
import { readEditConfig, readPackageConfig, resolveDocName } from "./registry.mjs";
import {
  applyLiftToDoc,
  applyRippleToDoc,
  findGapsInSpans,
  findSoundClip,
  MIN_SEG,
  probeClipDuration,
  resolveLanes,
  resolveSpanOverwrites,
  round6,
} from "./timing-algebra.mjs";

const SLOT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const FORBIDDEN_SLOTS = new Set(["__proto__", "constructor", "prototype", ".", ".."]);
const assertValidSlot = (slot) => {
  if (typeof slot !== "string" || !SLOT_RE.test(slot) || FORBIDDEN_SLOTS.has(slot)) {
    throw new UsageError(`Invalid clipboard slot "${slot}"`);
  }
  return slot;
};
const CAM_COLORS = new Set(["amber", "blue", "green", "pink"]);
const DEFAULT_TRANSITIONS = {
  fx: "crossfade",
  len: 0.4,
  ease: "inOut",
  audioFadeIn: 0.15,
  audioFadeOut: 0.15,
  textIn: { fx: "fade", len: 0.25 },
  textOut: { fx: "fade", len: 0.25 },
};

const readJsonSafe = (filePath, fallback = null) => {
  if (!existsSync(filePath)) return fallback;
  try {
    return assertSafeJsonValue(JSON.parse(stripBom(readFileSync(filePath, "utf8"))), 0, filePath);
  } catch {
    return fallback;
  }
};

const readClipboardStore = (projectDir) => {
  const path = assertInsideDir(projectDir, join(".studio", "clipboard.json"), "Clipboard store");
  const raw = readJsonSafe(path, null);
  return isPlainObject(raw) && isPlainObject(raw.slots) ? raw : { slots: {} };
};

const writeClipboardSlot = (projectDir, slot, bundle) => {
  const path = assertInsideDir(projectDir, join(".studio", "clipboard.json"), "Clipboard store");
  withFileLockSync(path, () => {
    const store = readClipboardStore(projectDir);
    store.slots[slot] = bundle;
    atomicWriteJsonSync(path, store, { compact: false });
  });
};

const extractTimedTreeSpan = (value, from, to) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      return value
        .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9)
        .map((k) => ({ ...structuredClone(k), t: round6(Math.max(0, k.t - from)) }));
    }
    return value.map((v) => extractTimedTreeSpan(v, from, to));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = extractTimedTreeSpan(v, from, to);
    }
    return out;
  }
  return value;
};

const rebaseTimedTree = (value, at) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      return value.map((k) => ({
        ...structuredClone(k),
        ...(k.id !== undefined ? { id: randomUUID() } : {}),
        t: round6(k.t + at),
      }));
    }
    return value.map((v) => rebaseTimedTree(v, at));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rebaseTimedTree(v, at);
    }
    return out;
  }
  return value;
};

const mergeTimedTrees = (base, incoming) => {
  if (Array.isArray(base) && Array.isArray(incoming)) {
    if (
      base.every((v) => isPlainObject(v) && typeof v.t === "number") &&
      incoming.every((v) => isPlainObject(v) && typeof v.t === "number")
    ) {
      return [...base, ...incoming].sort((a, b) => a.t - b.t);
    }
    return incoming.length ? incoming : base;
  }
  if (isPlainObject(base) && isPlainObject(incoming)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(incoming)) {
      out[k] = Object.hasOwn(out, k) ? mergeTimedTrees(out[k], v) : structuredClone(v);
    }
    return out;
  }
  return incoming !== undefined ? structuredClone(incoming) : base;
};

const countTimedTreeKeys = (value) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) return value.length;
    return value.reduce((sum, v) => sum + countTimedTreeKeys(v), 0);
  }
  if (isPlainObject(value)) {
    return Object.values(value).reduce((sum, v) => sum + countTimedTreeKeys(v), 0);
  }
  return 0;
};

const extractLaneSpan = (lane, data, from, to) => {
  const dur = round6(to - from);
  if (lane === "cam") {
    const rows = sortCamKeys(Array.isArray(data) ? data : []);
    const items = rows
      .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9)
      .map((k) => ({ ...structuredClone(k), t: round6(Math.max(0, k.t - from)) }));
    return { data: items, count: items.length };
  }
  if (lane === "shots") {
    const rows = sortShots(Array.isArray(data) ? data : []);
    const items = rows
      .filter((s) => s.t >= from - 1e-9 && s.t < to - 1e-9)
      .map((s) => {
        const copy = structuredClone(s);
        copy.t = round6(Math.max(0, s.t - from));
        if (Array.isArray(copy.hits)) {
          copy.hits = copy.hits
            .filter((h) => h.t >= from - 1e-9 && h.t <= to + 1e-9)
            .map((h) => ({ ...h, t: round6(Math.max(0, h.t - from)) }));
        }
        return copy;
      });
    return { data: items, count: items.length };
  }
  if (lane === "lights") {
    const keys = Array.isArray(data) ? data : (data.keys ?? []);
    const items = keys
      .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9)
      .map((k) => ({ ...structuredClone(k), t: round6(Math.max(0, k.t - from)) }));
    return { data: items, count: items.length };
  }
  if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
    const items = (data.items ?? [])
      .filter((it) => it.to > from + 1e-9 && it.from < to - 1e-9)
      .map((it) => {
        const copy = structuredClone(it);
        const clampedFrom = Math.max(from, it.from);
        const clampedTo = Math.min(to, it.to);
        if (lane === "openfilm" && clampedFrom > it.from) {
          copy.offset = round6((it.offset ?? 0) + (clampedFrom - it.from));
        }
        copy.from = round6(clampedFrom - from);
        copy.to = round6(Math.min(dur, clampedTo - from));
        return copy;
      })
      .filter((it) => it.to > it.from + 1e-6);
    return { data: items, count: items.length };
  }
  if (lane === "sound") {
    const beds = (data.beds ?? [])
      .filter((b) => b.to > from + 1e-9 && b.from < to - 1e-9)
      .map((b) => {
        const copy = structuredClone(b);
        const clampedFrom = Math.max(from, b.from);
        const clampedTo = Math.min(to, b.to);
        if (clampedFrom > b.from) {
          copy.start = round6((b.start ?? 0) + (clampedFrom - b.from) * (b.rate ?? 1));
        }
        copy.from = round6(clampedFrom - from);
        copy.to = round6(Math.min(dur, clampedTo - from));
        return copy;
      })
      .filter((b) => b.to > b.from + 1e-6);
    const sfx = (data.sfx ?? [])
      .filter((s) => s.at >= from - 1e-9 && s.at < to - 1e-9)
      .map((s) => ({ ...structuredClone(s), at: round6(Math.max(0, s.at - from)) }));
    return { data: { beds, sfx }, count: beds.length + sfx.length };
  }
  if (lane === "markers") {
    const raw = Array.isArray(data) ? data : (data.items ?? []);
    const items = raw
      .filter((m) => {
        const mf = m.from ?? m.t ?? 0;
        const mt = m.to ?? (m.duration !== undefined ? mf + m.duration : mf);
        return mt >= from - 1e-9 && mf <= to + 1e-9;
      })
      .map((m) => {
        const copy = structuredClone(m);
        if (copy.t !== undefined) copy.t = round6(Math.max(0, copy.t - from));
        if (copy.from !== undefined) copy.from = round6(Math.max(0, copy.from - from));
        if (copy.to !== undefined) copy.to = round6(Math.min(dur, Math.max(0, copy.to - from)));
        return copy;
      });
    return { data: items, count: items.length };
  }
  if (lane.startsWith("keys/")) {
    const extracted = extractTimedTreeSpan(data, from, to);
    return { data: extracted, count: countTimedTreeKeys(extracted) };
  }
  return { data: null, count: 0 };
};

const pickFreeNumericTrack = (existingItems, incomingItems) => {
  const occupied = new Map();
  for (const it of existingItems) {
    const tr = it.track ?? 0;
    if (!occupied.has(tr)) occupied.set(tr, []);
    occupied.get(tr).push([it.from, it.to]);
  }
  for (let tr = 0; tr < 1000; tr++) {
    const spans = occupied.get(tr) ?? [];
    const collides = incomingItems.some((inc) =>
      spans.some(([f, t]) => inc.from < t - 1e-9 && inc.to > f + 1e-9),
    );
    if (!collides) return tr;
  }
  return 0;
};

const pickFreeSoundTrack = (soundDoc, incomingBeds) => {
  const existingTracks = Array.isArray(soundDoc.tracks) ? soundDoc.tracks : null;
  const beds = soundDoc.beds ?? [];
  if (existingTracks && existingTracks.length) {
    for (const tr of existingTracks) {
      const same = beds.filter((b) => b.track === tr.id);
      const collides = incomingBeds.some((inc) =>
        same.some((b) => inc.from < b.to - 1e-9 && inc.to > b.from + 1e-9),
      );
      if (!collides) return tr.id;
    }
    for (let n = 1; n < 1000; n++) {
      const cand = `paste-${n}`;
      if (!existingTracks.some((t) => t.id === cand)) {
        existingTracks.push({ id: cand, name: `Paste ${n}`, role: "custom" });
        return cand;
      }
    }
  }
  return undefined;
};

const pasteBundleAt = async (bundle, params, ctx) => {
  const at = round6(await ctx.resolveTime(params.at, params.clock ?? "scene"));
  const bundleLanes = Object.keys(bundle.lanes ?? {});
  let targetLanes = bundleLanes;
  if (params.lanes !== undefined) {
    const allowed = new Set(await resolveLanes(params.lanes, params.linked, ctx));
    targetLanes = bundleLanes.filter((l) => allowed.has(l));
  } else if (params.linked === false) {
    targetLanes = bundleLanes.filter((l) => l !== "markers");
  }

  const changed = [];
  const pastedCounts = {};
  const createdIds = [];
  const overwritten = [];

  for (const lane of targetLanes) {
    const slice = bundle.lanes[lane];
    if (slice === undefined || slice === null) continue;

    if (lane === "cam") {
      if (!Array.isArray(slice) || !slice.length) continue;
      const got = await ctx.readOrDefault("cam");
      const existing = sortCamKeys(structuredClone(got.data ?? []));
      const idMap = new Map();
      for (const k of slice) {
        if (typeof k.id === "string") idMap.set(k.id, randomUUID());
      }
      const pasted = slice.map((k) => {
        const copy = structuredClone(k);
        const newId = typeof k.id === "string" ? idMap.get(k.id) : randomUUID();
        copy.id = newId;
        createdIds.push(newId);
        copy.t = round6(k.t + at);
        if (typeof copy.tailId === "string") {
          if (idMap.has(copy.tailId)) {
            copy.tailId = idMap.get(copy.tailId);
          } else {
            delete copy.tailId;
            delete copy.keepTailOnMerge;
          }
        }
        return copy;
      });
      await ctx.write("cam", got.version, sortCamKeys([...existing, ...pasted]));
      changed.push("cam");
      pastedCounts.cam = pasted.length;
      continue;
    }

    if (lane === "shots") {
      if (!Array.isArray(slice) || !slice.length) continue;
      const got = await ctx.readOrDefault("shots");
      const existing = sortShots(structuredClone(got.data ?? []));
      const pasted = slice.map((s) => {
        const copy = structuredClone(s);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        copy.t = round6(s.t + at);
        if (Array.isArray(copy.hits)) {
          copy.hits = copy.hits.map((h) => ({ ...h, t: round6(h.t + at) }));
        }
        return copy;
      });
      const kept = [];
      for (let i = 0; i < existing.length; i++) {
        const ex = existing[i];
        const nextT = existing[i + 1]?.t ?? null;
        const hit = pasted.find((p) => Math.abs(p.t - ex.t) < 1e-4);
        if (hit) {
          overwritten.push({
            doc: "shots",
            id: ex.id ?? null,
            was: { from: ex.t, to: nextT },
            now: null,
            pieces: [],
          });
          continue;
        }
        kept.push(ex);
      }
      await ctx.write("shots", got.version, sortShots([...kept, ...pasted]));
      changed.push("shots");
      pastedCounts.shots = pasted.length;
      continue;
    }

    if (lane === "lights") {
      if (!Array.isArray(slice) || !slice.length) continue;
      const got = await ctx.readOrDefault("lights");
      const isArr = Array.isArray(got.data);
      const existing = structuredClone(isArr ? got.data : (got.data.keys ?? []));
      const pasted = slice.map((k) => {
        const copy = structuredClone(k);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        copy.t = round6(k.t + at);
        if (Array.isArray(copy.practicals)) {
          copy.practicals = copy.practicals.map((p) => ({ ...p, id: randomUUID() }));
        }
        return copy;
      });
      const merged = [...existing, ...pasted].sort((a, b) => a.t - b.t);
      await ctx.write("lights", got.version, isArr ? merged : { ...got.data, keys: merged });
      changed.push("lights");
      pastedCounts.lights = pasted.length;
      continue;
    }

    if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
      if (!Array.isArray(slice) || !slice.length) continue;
      const got = await ctx.readOrDefault(lane);
      const doc = structuredClone(got.data ?? { items: [] });
      const existing = doc.items ?? [];
      const pasted = slice.map((it) => {
        const copy = structuredClone(it);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        copy.from = round6(it.from + at);
        copy.to = round6(it.to + at);
        return copy;
      });
      let finalItems;
      if (params.autoFree) {
        const freeTrack = pickFreeNumericTrack(existing, pasted);
        for (const it of pasted) it.track = freeTrack;
        finalItems = [...existing, ...pasted];
      } else {
        const res = resolveSpanOverwrites(lane, existing, pasted, { defaultTrack: 0 });
        overwritten.push(...res.overwritten);
        finalItems = [...res.items, ...pasted];
      }
      doc.items = finalItems;
      await ctx.write(lane, got.version, doc);
      changed.push(lane);
      pastedCounts[lane] = pasted.length;
      continue;
    }

    if (lane === "sound") {
      const sliceBeds = Array.isArray(slice?.beds) ? slice.beds : [];
      const sliceSfx = Array.isArray(slice?.sfx) ? slice.sfx : [];
      if (!sliceBeds.length && !sliceSfx.length) continue;
      const got = await ctx.readOrDefault("sound");
      const doc = structuredClone(got.data ?? { beds: [], sfx: [] });
      const existingTrackIds = new Set((doc.tracks ?? []).map((t) => t.id));
      const pastedBeds = sliceBeds.map((b) => {
        const copy = structuredClone(b);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        copy.from = round6(b.from + at);
        copy.to = round6(b.to + at);
        if (copy.track && doc.tracks && !existingTrackIds.has(copy.track)) delete copy.track;
        return copy;
      });
      const pastedSfx = sliceSfx.map((s) => {
        const copy = structuredClone(s);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        copy.at = round6(s.at + at);
        if (copy.track && doc.tracks && !existingTrackIds.has(copy.track)) delete copy.track;
        return copy;
      });
      if (pastedBeds.length) {
        if (params.autoFree) {
          const freeTrack = pickFreeSoundTrack(doc, pastedBeds);
          if (freeTrack !== undefined) {
            for (const b of pastedBeds) b.track = freeTrack;
          }
          doc.beds = [...(doc.beds ?? []), ...pastedBeds];
        } else {
          const res = resolveSpanOverwrites("sound", doc.beds ?? [], pastedBeds, {
            defaultTrack: "",
            adjustAudioStart: true,
          });
          overwritten.push(...res.overwritten);
          doc.beds = [...res.items, ...pastedBeds];
        }
      }
      if (pastedSfx.length) {
        doc.sfx = [...(doc.sfx ?? []), ...pastedSfx];
      }
      await ctx.write("sound", got.version, doc);
      changed.push("sound");
      pastedCounts.sound = pastedBeds.length + pastedSfx.length;
      continue;
    }

    if (lane === "markers") {
      if (!Array.isArray(slice) || !slice.length) continue;
      const got = await ctx.readOrDefault("markers");
      const isArr = Array.isArray(got.data);
      const existing = structuredClone(isArr ? got.data : (got.data.items ?? []));
      const pasted = slice.map((m) => {
        const copy = structuredClone(m);
        copy.id = randomUUID();
        createdIds.push(copy.id);
        if (copy.t !== undefined) copy.t = round6(m.t + at);
        if (copy.from !== undefined) copy.from = round6(m.from + at);
        if (copy.to !== undefined) copy.to = round6(m.to + at);
        return copy;
      });
      const merged = [...existing, ...pasted];
      await ctx.write("markers", got.version, isArr ? merged : { ...got.data, items: merged });
      changed.push("markers");
      pastedCounts.markers = pasted.length;
      continue;
    }

    if (lane.startsWith("keys/")) {
      const count = countTimedTreeKeys(slice);
      if (!count) continue;
      const got = await ctx.readOrDefault(lane);
      const rebased = rebaseTimedTree(slice, at);
      const merged = mergeTimedTrees(got.data ?? {}, rebased);
      await ctx.write(lane, got.version, merged);
      changed.push(lane);
      pastedCounts[lane] = count;
    }
  }

  return { changed, at, pastedCounts, createdIds, overwritten };
};

const getFieldByPath = (obj, dotted) => {
  if (!obj || typeof obj !== "object" || typeof dotted !== "string") return undefined;
  let cur = obj;
  for (const part of dotted.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (!Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
};

const effectiveEnabledOf = (lane, item) => {
  if (lane === "sound" || lane === "cam") return item.muted !== true;
  if (lane === "text") return item.hidden !== true;
  if (lane === "adjustment") return item.grade?.enabled !== false;
  return item.enabled !== false;
};

const setEnabledOnItem = (lane, item, nextEnabled) => {
  if (lane === "sound" || lane === "cam") {
    item.muted = !nextEnabled;
    return "muted";
  }
  if (lane === "text") {
    item.hidden = !nextEnabled;
    return "hidden";
  }
  if (lane === "adjustment") {
    item.grade = { ...item.grade, enabled: nextEnabled };
    return "grade.enabled";
  }
  item.enabled = nextEnabled;
  return "enabled";
};

const selectTargetsInArray = (arr, { id, index, ids, indices, from, to, getSpan }) => {
  const hasIds = id !== undefined || Array.isArray(ids);
  const hasIndices = index !== undefined || Array.isArray(indices);
  const hasRange = from !== undefined && to !== undefined;
  if (!hasIds && !hasIndices && !hasRange) {
    throw new UsageError("Specify id, index, ids, indices, or both from & to");
  }
  const idSet = new Set([...(id !== undefined ? [id] : []), ...(Array.isArray(ids) ? ids : [])]);
  const idxSet = new Set([
    ...(index !== undefined ? [index] : []),
    ...(Array.isArray(indices) ? indices : []),
  ]);
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    const span = getSpan(it, i);
    let match = false;
    if (idSet.size && it?.id !== undefined && idSet.has(it.id)) match = true;
    if (idxSet.size && idxSet.has(i)) match = true;
    if (hasRange && span.to > from + 1e-9 && span.from < to - 1e-9) match = true;
    if (match) out.push(i);
  }
  return out;
};

const spliceHoldInTimedTree = (value, at, duration, ripple) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      const sorted = [...value].sort((a, b) => a.t - b.t);
      const base = sorted.findLast((k) => k.t <= at + 1e-9) ?? sorted[0];
      if (!base) return { data: value, added: 0 };
      const shifted = sorted.map((k) => {
        if (ripple && k.t > at + 1e-6) {
          return { ...k, t: round6(k.t + duration) };
        }
        return k;
      });
      const holdStart = {
        ...structuredClone(base),
        ...(base.id !== undefined ? { id: randomUUID() } : {}),
        t: at,
        motion: "hold",
      };
      const holdEnd = {
        ...structuredClone(base),
        ...(base.id !== undefined ? { id: randomUUID() } : {}),
        t: round6(at + duration),
      };
      delete holdEnd.motion;
      const merged = [...shifted.filter((k) => Math.abs(k.t - at) > 1e-6), holdStart, holdEnd].sort(
        (a, b) => a.t - b.t,
      );
      return { data: merged, added: 2 };
    }
    let added = 0;
    const next = value.map((v) => {
      const r = spliceHoldInTimedTree(v, at, duration, ripple);
      added += r.added;
      return r.data;
    });
    return { data: next, added };
  }
  if (isPlainObject(value)) {
    let added = 0;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const r = spliceHoldInTimedTree(v, at, duration, ripple);
      added += r.added;
      out[k] = r.data;
    }
    return { data: out, added };
  }
  return { data: value, added: 0 };
};

const listFilesRecursive = (dir, base = dir) => {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, base));
    else if (entry.isFile()) {
      out.push(full.slice(base.length + 1).replaceAll("\\", "/"));
    }
  }
  return out;
};

const scaleCoord = (val, oldDim, newDim, scale) => {
  if (typeof val !== "number" || !Number.isFinite(val)) return val;
  if (Math.abs(val) <= 1.5) {
    const mapped = 0.5 + (val - 0.5) * ((scale * oldDim) / newDim);
    return round6(Math.max(0, Math.min(1, mapped)));
  }
  return round6(newDim / 2 + (val - oldDim / 2) * scale);
};

const executeTrim = async (params, ctx, { computeTarget }) => {
  const lane = resolveDocName(params.lane, ctx.projectDir);
  const edge = params.edge;
  const ripple = Boolean(params.ripple);

  if (lane === "shots") {
    const got = await ctx.readOrDefault("shots");
    const rows = sortShots(structuredClone(got.data ?? []));
    const idx =
      params.id !== undefined ? rows.findIndex((s) => s.id === params.id) : (params.index ?? -1);
    if (idx < 0 || !rows[idx]) throw new OpError("Shot not found", "NOT_FOUND");
    const boundaryIdx = edge === "in" ? idx : idx + 1;
    if (boundaryIdx <= 0 || boundaryIdx >= rows.length) {
      throw new UsageError(`Cannot trim ${edge} edge of boundary shot ${idx}`);
    }
    const oldT = rows[boundaryIdx].t;
    const prevBound = rows[boundaryIdx - 1].t;
    const nextBound = rows[boundaryIdx + 1]?.t ?? Infinity;
    const rawTarget = await computeTarget({ oldEdge: oldT, prevBound, nextBound });
    const targetT = round6(rawTarget);
    if (targetT <= prevBound + MIN_SEG - 1e-9) {
      throw new UsageError(`Trim target ${targetT} collapses previous shot at ${prevBound}`);
    }
    const delta = round6(targetT - oldT);
    const overwritten = [];
    if (ripple) {
      for (let i = boundaryIdx; i < rows.length; i++) {
        rows[i].t = round6(rows[i].t + delta);
        if (Array.isArray(rows[i].hits)) {
          rows[i].hits = rows[i].hits.map((h) => ({ ...h, t: Math.max(0, round6(h.t + delta)) }));
        }
      }
    } else {
      if (targetT >= nextBound - MIN_SEG + 1e-9) {
        throw new UsageError(`Trim target ${targetT} exceeds next shot boundary ${nextBound}`);
      }
      rows[boundaryIdx].t = targetT;
      if (delta < 0) {
        const prev = rows[boundaryIdx - 1];
        overwritten.push({
          doc: "shots",
          id: prev.id ?? null,
          was: { from: prev.t, to: oldT },
          now: { from: prev.t, to: targetT },
          pieces: [{ id: prev.id ?? null, from: prev.t, to: targetT }],
        });
      } else if (delta > 0) {
        const next = rows[boundaryIdx];
        const nextEnd = rows[boundaryIdx + 1]?.t ?? null;
        overwritten.push({
          doc: "shots",
          id: next.id ?? null,
          was: { from: oldT, to: nextEnd },
          now: { from: targetT, to: nextEnd },
          pieces: [{ id: next.id ?? null, from: targetT, to: nextEnd }],
        });
      }
    }
    await ctx.write("shots", got.version, sortShots(rows));
    return {
      changed: ["shots"],
      result: {
        lane: "shots",
        edge,
        from: rows[idx].t,
        to: rows[idx + 1]?.t ?? null,
        delta,
        overwritten,
      },
    };
  }

  if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "sound") {
    const got = await ctx.readOrDefault(lane);
    const doc = structuredClone(got.data);
    const isSound = lane === "sound";
    const listName = isSound ? (params.list ?? "beds") : "items";
    const arr = isSound ? (doc[listName] ?? []) : (doc.items ?? []);
    const idx =
      params.id !== undefined ? arr.findIndex((it) => it.id === params.id) : (params.index ?? -1);
    if (idx < 0 || !arr[idx]) throw new OpError("Clip not found for trim", "NOT_FOUND");
    const item = arr[idx];
    const isSfx = isSound && listName === "sfx";
    const oldFrom = isSfx ? item.at : item.from;
    const oldTo = isSfx ? round6(item.at + (item.length ?? 1)) : item.to;
    const defaultTrack = isSound ? "" : 0;
    const trackKey = String(item.track ?? defaultTrack);
    const sameTrack = arr
      .filter((it) => it !== item && String(it.track ?? defaultTrack) === trackKey)
      .map((it) => ({
        from: isSfx ? it.at : it.from,
        to: isSfx ? it.at + (it.length ?? 1) : it.to,
      }));
    const prevNeighbor = sameTrack
      .filter((s) => s.to <= oldFrom + 1e-6)
      .sort((a, b) => b.to - a.to)[0];
    const nextNeighbor = sameTrack
      .filter((s) => s.from >= oldTo - 1e-6)
      .sort((a, b) => a.from - b.from)[0];

    const oldEdge = edge === "in" ? oldFrom : oldTo;
    const rawTarget = await computeTarget({
      oldEdge,
      prevBound: prevNeighbor ? prevNeighbor.to : 0,
      nextBound: nextNeighbor ? nextNeighbor.from : null,
    });
    const targetT = round6(rawTarget);
    const newFrom = edge === "in" ? targetT : oldFrom;
    const newTo = edge === "out" ? targetT : oldTo;
    if (newFrom < 0) throw new UsageError(`Trim moves start below 0 (${newFrom})`);
    if (newTo <= newFrom + MIN_SEG - 1e-9) {
      throw new UsageError(`Trim collapses clip [${newFrom}, ${newTo}]`);
    }
    const delta = round6(targetT - oldEdge);

    if (edge === "in") {
      if (isSfx) {
        item.at = newFrom;
        item.length = round6(newTo - newFrom);
        item.start = Math.max(0, round6((item.start ?? 0) + (newFrom - oldFrom)));
      } else {
        item.from = newFrom;
        if (isSound) item.start = Math.max(0, round6((item.start ?? 0) + (newFrom - oldFrom)));
        if (lane === "openfilm") {
          item.offset = Math.max(0, round6((item.offset ?? 0) + (newFrom - oldFrom)));
        }
      }
    } else if (isSfx) {
      item.length = round6(newTo - newFrom);
    } else {
      item.to = newTo;
    }

    const overwritten = [];
    if (ripple && !isSfx) {
      const rippleAt = edge === "out" ? oldTo : oldFrom;
      if (delta !== 0) {
        for (const other of arr) {
          if (other === item) continue;
          if (other.from >= rippleAt - 1e-9) {
            const nf = round6(other.from + delta);
            const nt = round6(other.to + delta);
            if (nf < 0 || nt <= nf) throw new OpError("Ripple trim below 0", "NEGATIVE_TIME");
            other.from = nf;
            other.to = nt;
          }
        }
      }
    } else if (!isSfx) {
      const skip = new Set([item]);
      const res = resolveSpanOverwrites(
        lane,
        arr,
        [{ from: newFrom, to: newTo, track: item.track }],
        { defaultTrack, adjustAudioStart: isSound, skipSet: skip },
      );
      overwritten.push(...res.overwritten);
      if (isSound) doc[listName] = res.items;
      else doc.items = res.items;
    }

    await ctx.write(lane, got.version, doc);
    return {
      changed: [lane],
      result: { lane, edge, from: newFrom, to: newTo, delta, overwritten },
    };
  }

  throw new UsageError(`Trim is not supported on lane "${lane}"`);
};

const detectThroughEditsForDoc = (lane, data) => {
  const found = [];
  if (lane === "shots") {
    const rows = sortShots(Array.isArray(data) ? data : []);
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i];
      const b = rows[i + 1];
      if (b.transition) continue;
      if (a.stageId !== b.stageId) continue;
      if ((a.cameraClock ?? "scene") !== (b.cameraClock ?? "scene")) continue;
      if (!equalJson(a.camera ?? null, b.camera ?? null)) continue;
      if (!equalJson(a.adjust ?? null, b.adjust ?? null)) continue;
      const sameName =
        !b.name ||
        b.name === a.name ||
        (typeof a.name === "string" && b.name.startsWith(`${a.name} (`));
      if (!sameName) continue;
      found.push({
        doc: "shots",
        at: b.t,
        leftId: a.id ?? null,
        rightId: b.id ?? null,
        leftIndex: i,
        rightIndex: i + 1,
      });
    }
    return found;
  }
  if (lane === "sound") {
    const beds = data?.beds ?? [];
    const byTrack = new Map();
    beds.forEach((b, idx) => {
      const k = String(b.track ?? "");
      if (!byTrack.has(k)) byTrack.set(k, []);
      byTrack.get(k).push({ item: b, idx });
    });
    for (const [track, list] of byTrack) {
      list.sort((x, y) => x.item.from - y.item.from || x.item.to - y.item.to);
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i].item;
        const b = list[i + 1].item;
        if (Math.abs(a.to - b.from) > 1e-4) continue;
        if (a.name !== b.name) continue;
        if (a.gain !== b.gain) continue;
        if ((a.rate ?? 1) !== (b.rate ?? 1)) continue;
        if (Boolean(a.reverse) !== Boolean(b.reverse)) continue;
        const expectedStart = (a.start ?? 0) + (a.to - a.from) * (a.rate ?? 1);
        if (Math.abs(expectedStart - (b.start ?? 0)) > 1e-3) continue;
        found.push({
          doc: "sound",
          at: b.from,
          track,
          leftId: a.id ?? null,
          rightId: b.id ?? null,
          leftIndex: list[i].idx,
          rightIndex: list[i + 1].idx,
        });
      }
    }
    return found;
  }
  if (lane === "text") {
    const items = data?.items ?? [];
    const byTrack = new Map();
    items.forEach((it, idx) => {
      const k = String(it.track ?? 0);
      if (!byTrack.has(k)) byTrack.set(k, []);
      byTrack.get(k).push({ item: it, idx });
    });
    for (const [track, list] of byTrack) {
      list.sort((x, y) => x.item.from - y.item.from || x.item.to - y.item.to);
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i].item;
        const b = list[i + 1].item;
        if (Math.abs(a.to - b.from) > 1e-4) continue;
        if ((a.text ?? "") !== (b.text ?? "")) continue;
        if ((a.kind ?? "") !== (b.kind ?? "")) continue;
        if (a.color !== b.color || a.size !== b.size || a.x !== b.x || a.y !== b.y) continue;
        found.push({
          doc: "text",
          at: b.from,
          track: Number(track),
          leftId: a.id ?? null,
          rightId: b.id ?? null,
          leftIndex: list[i].idx,
          rightIndex: list[i + 1].idx,
        });
      }
    }
    return found;
  }
  return found;
};

export const registerR2AlgebraHygieneCommands = (registry) => {
  registry.register({
    id: "edit.copy",
    namespace: "edit",
    summary: "Copy a multi-lane [from, to] range into a rebased clipboard bundle (.studio/clipboard.json)",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      lanes: { type: ["array", "string"] },
      linked: { type: "boolean", default: true },
      slot: { type: "string", default: "default" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      assertValidSlot(params.slot);
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("edit.copy requires to > from");
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      const laneData = {};
      const counts = {};
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const extracted = extractLaneSpan(lane, got.data, from, to);
        if (extracted.count > 0) {
          laneData[lane] = extracted.data;
          counts[lane] = extracted.count;
        }
      }
      const bundle = {
        slot: params.slot,
        from,
        to,
        duration: round6(to - from),
        createdAt: new Date().toISOString(),
        lanes: laneData,
      };
      if (!ctx.dryRun) {
        writeClipboardSlot(ctx.projectDir, params.slot, bundle);
      }
      return {
        changed: [],
        result: { slot: params.slot, from, to, duration: bundle.duration, counts, payload: bundle },
      };
    },
  });

  registry.register({
    id: "edit.paste",
    namespace: "edit",
    summary: "Paste a copied multi-lane bundle at a target time with fresh UUIDs, tailId remap, and overwrite report",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      payload: { type: "object" },
      slot: { type: "string", default: "default" },
      lanes: { type: ["array", "string"] },
      autoFree: { type: "boolean", default: false },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      let bundle = params.payload;
      if (!bundle) {
        assertValidSlot(params.slot);
        const store = readClipboardStore(ctx.projectDir);
        bundle = Object.hasOwn(store.slots, params.slot) ? store.slots[params.slot] : undefined;
        if (!bundle) {
          throw new OpError(`Clipboard slot "${params.slot}" is empty`, "NOT_FOUND");
        }
      }
      const res = await pasteBundleAt(bundle, params, ctx);
      return {
        changed: res.changed,
        result: {
          at: res.at,
          pastedCounts: res.pastedCounts,
          createdIds: res.createdIds,
          overwritten: res.overwritten,
        },
      };
    },
  });

  registry.register({
    id: "edit.pasteInsert",
    namespace: "edit",
    summary: "Ripple-insert a copied multi-lane bundle at a target time, shifting downstream items and markers",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      payload: { type: "object" },
      slot: { type: "string", default: "default" },
      lanes: { type: ["array", "string"] },
      autoFree: { type: "boolean", default: false },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      let bundle = params.payload;
      if (!bundle) {
        assertValidSlot(params.slot);
        const store = readClipboardStore(ctx.projectDir);
        bundle = Object.hasOwn(store.slots, params.slot) ? store.slots[params.slot] : undefined;
        if (!bundle) {
          throw new OpError(`Clipboard slot "${params.slot}" is empty`, "NOT_FOUND");
        }
      }
      const duration = Number(bundle.duration ?? 0);
      if (!(duration > 0)) {
        throw new UsageError("Clipboard bundle must have a positive duration for edit.pasteInsert");
      }
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      const bundleLanes = Object.keys(bundle.lanes ?? {});
      const rippleLanes =
        params.lanes !== undefined
          ? await resolveLanes(params.lanes, params.linked, ctx)
          : [...new Set([...bundleLanes, ...(params.linked !== false ? ["markers"] : [])])];

      const shiftedCounts = {};
      const changedSet = new Set();
      for (const lane of rippleLanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const shifted = applyRippleToDoc(lane, got.data, at, duration);
        if (shifted.shifted > 0) {
          await ctx.write(lane, got.version, shifted.data);
          shiftedCounts[lane] = shifted.shifted;
          changedSet.add(lane);
        }
      }

      const pasted = await pasteBundleAt(bundle, params, ctx);
      for (const c of pasted.changed) changedSet.add(c);
      return {
        changed: [...changedSet],
        result: {
          at,
          duration,
          shiftedCounts,
          pastedCounts: pasted.pastedCounts,
          createdIds: pasted.createdIds,
          overwritten: pasted.overwritten,
        },
      };
    },
  });

  registry.register({
    id: "edit.find",
    namespace: "edit",
    summary: "Search timeline items across lanes by structured predicates and return canonical selectors",
    effect: "read",
    rangePair: true,
    params: {
      lanes: { type: ["array", "string"] },
      text: { type: "string" },
      regex: { type: "string" },
      label: { type: "string" },
      enabled: { type: "boolean" },
      muted: { type: "boolean" },
      track: { type: ["number", "string"] },
      field: { type: "string" },
      value: { type: "any" },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      let rx = null;
      if (params.regex !== undefined) {
        try {
          rx = new RegExp(params.regex, "i");
        } catch (err) {
          throw new UsageError(`Invalid regex "${params.regex}": ${err.message}`);
        }
      }
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : undefined;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : undefined;
      if (from !== undefined && to !== undefined && to < from) {
        throw new UsageError("edit.find requires to >= from");
      }
      const lanes = await resolveLanes(params.lanes, true, ctx);
      const metaStore = readJsonSafe(
        assertInsideDir(ctx.projectDir, join(".studio", "metadata.json"), "Metadata store"),
        {},
      );
      const itemMeta = isPlainObject(metaStore?.items) ? metaStore.items : {};

      const matches = [];
      const testRow = (doc, row, index, { from: itemFrom, to: itemTo, track, list, summary }) => {
        if (from !== undefined && to !== undefined) {
          const spanEnd = itemTo ?? itemFrom;
          if (spanEnd < from - 1e-9 || itemFrom > to + 1e-9) return;
        }
        if (params.track !== undefined && String(track ?? "") !== String(params.track)) return;
        const laneMeta =
          Object.hasOwn(itemMeta, doc) && isPlainObject(itemMeta[doc]) ? itemMeta[doc] : null;
        const byId =
          row?.id !== undefined && laneMeta && Object.hasOwn(laneMeta, row.id)
            ? laneMeta[row.id]
            : undefined;
        const byIdx =
          laneMeta && Object.hasOwn(laneMeta, String(index)) ? laneMeta[String(index)] : undefined;
        const flat =
          row?.id !== undefined && Object.hasOwn(itemMeta, row.id) ? itemMeta[row.id] : undefined;
        const meta = isPlainObject(byId)
          ? byId
          : isPlainObject(byIdx)
            ? byIdx
            : isPlainObject(flat)
              ? flat
              : null;
        if (params.label !== undefined) {
          const want = params.label.toLowerCase();
          const cand = [row?.label, row?.name, meta?.label].filter((v) => typeof v === "string");
          if (!cand.some((c) => c.toLowerCase().includes(want))) return;
        }
        const effEnabled = effectiveEnabledOf(doc, row);
        if (params.enabled !== undefined && effEnabled !== params.enabled) return;
        if (params.muted !== undefined) {
          const isMuted =
            doc === "sound" || doc === "cam" ? Boolean(row?.muted) : !effEnabled;
          if (isMuted !== params.muted) return;
        }
        if (params.text !== undefined) {
          const q = params.text.toLowerCase();
          const hay = [
            row?.text,
            row?.name,
            row?.reason,
            row?.comment,
            row?.label,
            row?.asset,
            row?.preset,
          ]
            .filter((v) => typeof v === "string")
            .join(" ");
          if (!hay.toLowerCase().includes(q) && !JSON.stringify(row).toLowerCase().includes(q)) {
            return;
          }
        }
        if (rx) {
          const hay = [row?.text, row?.name, row?.reason, row?.comment, row?.label, row?.asset]
            .filter((v) => typeof v === "string")
            .join(" ");
          if (!rx.test(hay) && !rx.test(JSON.stringify(row))) return;
        }
        if (params.field !== undefined) {
          const val = getFieldByPath(row, params.field) ?? getFieldByPath(meta, params.field);
          if (val === undefined) return;
          if (params.value !== undefined && !equalJson(val, params.value)) {
            if (String(val) !== String(params.value)) return;
          }
        }
        matches.push({
          doc,
          ...(list ? { list } : {}),
          id: row?.id ?? null,
          index,
          from: itemFrom,
          to: itemTo ?? itemFrom,
          summary,
        });
      };

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists || !got.data) continue;
        if (lane === "cam") {
          (Array.isArray(got.data) ? got.data : []).forEach((k, i) =>
            testRow("cam", k, i, {
              from: k.t,
              to: k.t,
              summary: k.reason ?? (k.cut ? "cam cut" : `cam@${k.t}`),
            }),
          );
        } else if (lane === "shots") {
          const rows = Array.isArray(got.data) ? got.data : [];
          rows.forEach((s, i) =>
            testRow("shots", s, i, {
              from: s.t,
              to: rows[i + 1]?.t ?? s.t,
              summary: s.name ?? `shot[${i}]`,
            }),
          );
        } else if (lane === "lights") {
          const keys = Array.isArray(got.data) ? got.data : (got.data.keys ?? []);
          keys.forEach((k, i) =>
            testRow("lights", k, i, {
              from: k.t,
              to: k.t,
              summary: k.preset ?? `light@${k.t}`,
            }),
          );
        } else if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
          (got.data.items ?? []).forEach((it, i) =>
            testRow(lane, it, i, {
              from: it.from,
              to: it.to,
              track: it.track ?? 0,
              summary: it.text ?? it.name ?? it.asset ?? `${lane}[${i}]`,
            }),
          );
        } else if (lane === "sound") {
          (got.data.beds ?? []).forEach((b, i) =>
            testRow("sound", b, i, {
              list: "beds",
              from: b.from,
              to: b.to,
              track: b.track ?? "",
              summary: b.name ?? `bed[${i}]`,
            }),
          );
          (got.data.sfx ?? []).forEach((s, i) =>
            testRow("sound", s, i, {
              list: "sfx",
              from: s.at,
              to: s.length !== undefined ? round6(s.at + s.length) : s.at,
              track: s.track ?? "",
              summary: s.name ?? `sfx[${i}]`,
            }),
          );
        } else if (lane === "markers") {
          const items = Array.isArray(got.data) ? got.data : (got.data.items ?? []);
          items.forEach((m, i) => {
            const mf = m.from ?? m.t ?? 0;
            const mt = m.to ?? (m.duration !== undefined ? round6(mf + m.duration) : mf);
            testRow("markers", m, i, {
              from: mf,
              to: mt,
              summary: m.name ?? m.comment ?? `marker[${i}]`,
            });
          });
        }
      }

      return { changed: [], result: { count: matches.length, matches } };
    },
  });

  registry.register({
    id: "edit.removeAttributes",
    namespace: "edit",
    summary: "Strip selected attribute groups (grade, optics, handheld, ease, filters, reverb, etc.) from target items",
    effect: "write",
    rangePair: true,
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      list: { type: "string", enum: ["beds", "sfx"] },
      attributes: { type: "array", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!params.attributes.length) {
        throw new UsageError("edit.removeAttributes requires a non-empty attributes array");
      }
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : undefined;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : undefined;
      const got = await ctx.readOrDefault(lane);
      const doc = structuredClone(got.data);

      const getArr = () => {
        if (lane === "lights") return Array.isArray(doc) ? doc : (doc.keys ?? []);
        if (lane === "text" || lane === "adjustment" || lane === "openfilm") return doc.items ?? [];
        if (lane === "sound") return doc[params.list ?? "beds"] ?? [];
        if (lane === "cam" || lane === "shots") return Array.isArray(doc) ? doc : [];
        throw new UsageError(`edit.removeAttributes does not support lane "${lane}"`);
      };
      const arr = getArr();
      const targets = selectTargetsInArray(arr, {
        ...params,
        from,
        to,
        getSpan: (it, i) => {
          if (lane === "shots") return { from: it.t, to: arr[i + 1]?.t ?? Infinity };
          if (lane === "cam" || lane === "lights") return { from: it.t, to: it.t + 1e-6 };
          if (lane === "sound" && params.list === "sfx") {
            return { from: it.at, to: it.at + (it.length ?? 1e-6) };
          }
          return { from: it.from, to: it.to };
        },
      });

      const stripFromItem = (item) => {
        let stripped = false;
        for (const rawAttr of params.attributes) {
          const attr = String(rawAttr);
          if (attr === "grade") {
            if (lane === "shots" && item.adjust !== undefined) {
              delete item.adjust;
              stripped = true;
            } else if (lane === "adjustment") {
              item.grade = { enabled: true };
              stripped = true;
            }
          } else if (attr === "effects") {
            for (const k of ["filters", "reverb", "voiceFilter", "voiceStrength", "in", "out", "anim"]) {
              if (item[k] !== undefined) {
                delete item[k];
                stripped = true;
              }
            }
          } else if (attr === "ease") {
            for (const k of ["ease", "easeChannels"]) {
              if (item[k] !== undefined) {
                delete item[k];
                stripped = true;
              }
            }
          } else if (Object.hasOwn(item, attr)) {
            delete item[attr];
            stripped = true;
          }
        }
        return stripped;
      };

      let updated = 0;
      for (const idx of targets) {
        if (stripFromItem(arr[idx])) updated++;
      }
      if (updated > 0) await ctx.write(lane, got.version, doc);
      return {
        changed: updated > 0 ? [lane] : [],
        result: { lane, updated, attributes: params.attributes },
      };
    },
  });

  registry.register({
    id: "edit.rippleDeleteHead",
    namespace: "edit",
    summary: "Trim slack head [item.from, at] on target clip/shot and ripple downstream items closed",
    effect: "write",
    params: {
      lanes: { type: ["array", "string"] },
      at: { type: "time", required: true },
      id: { type: "string" },
      index: { type: "number" },
      linked: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      const lanes = await resolveLanes(params.lanes, params.linked, ctx);
      let headFrom = null;

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        if (lane === "shots") {
          const rows = sortShots(got.data ?? []);
          const idx =
            params.id !== undefined
              ? rows.findIndex((s) => s.id === params.id)
              : params.index !== undefined
                ? params.index
                : rows.findIndex((s, i) => at > s.t + 1e-6 && at < (rows[i + 1]?.t ?? Infinity) - 1e-6);
          if (idx >= 0 && rows[idx] && at > rows[idx].t + 1e-6) {
            headFrom = rows[idx].t;
            break;
          }
        } else if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "sound") {
          const items = lane === "sound" ? (got.data.beds ?? []) : (got.data.items ?? []);
          const hit =
            params.id !== undefined
              ? items.find((it) => it.id === params.id)
              : params.index !== undefined
                ? items[params.index]
                : items.find((it) => at > it.from + 1e-6 && at < it.to - 1e-6);
          if (hit && at > hit.from + 1e-6 && at < hit.to - 1e-6) {
            headFrom = hit.from;
            break;
          }
        }
      }

      if (headFrom === null) {
        throw new OpError(`No clip or shot spanning head trim point at=${at}`, "NOT_FOUND");
      }
      const trimDur = round6(at - headFrom);
      const delta = -trimDur;
      const changed = [];
      const shiftedCounts = {};

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const lifted = applyLiftToDoc(lane, got.data, headFrom, at);
        const rippled = applyRippleToDoc(lane, lifted.data, at, delta);
        if (rippled.shifted) shiftedCounts[lane] = rippled.shifted;
        if (lifted.removed || lifted.trimmed || lifted.split || rippled.shifted) {
          await ctx.write(lane, got.version, rippled.data);
          changed.push(lane);
        }
      }

      return {
        changed,
        result: { from: headFrom, at, trimmedDuration: trimDur, lanes, shiftedCounts },
      };
    },
  });

  registry.register({
    id: "edit.removeUnused",
    namespace: "edit",
    summary: "Scan and optionally prune unreferenced sounds, LUTs, presets, and empty tracks (dry-run by default)",
    effect: "write",
    params: {
      apply: { type: "boolean", default: false },
      categories: { type: "array" },
    },
    async run(params, ctx) {
      const conf = readPackageConfig(ctx.projectDir);
      const cats = new Set(
        Array.isArray(params.categories) && params.categories.length
          ? params.categories
          : ["sounds", "luts", "presets", "emptyTracks"],
      );
      const [soundRes, textRes, adjRes, shotsRes, lightsRes, timingRes] = await Promise.all([
        ctx.read("sound").catch(() => null),
        ctx.read("text").catch(() => null),
        ctx.read("adjustment").catch(() => null),
        ctx.read("shots").catch(() => null),
        ctx.read("lights").catch(() => null),
        ctx.read("timing").catch(() => null),
      ]);

      const unused = { sounds: [], luts: [], presets: [], emptyTracks: [] };
      const shouldApply = Boolean(params.apply && !ctx.dryRun);
      const changed = [];
      let removedCount = 0;

      if (cats.has("sounds")) {
        const sfxDirRel = conf.sfx ?? "sound/sfx";
        const sfxDir = assertInsideDir(ctx.projectDir, sfxDirRel, "SFX directory");
        const usedSounds = new Set();
        if (soundRes?.data) {
          if (soundRes.data.narration) usedSounds.add(soundRes.data.narration);
          for (const b of soundRes.data.beds ?? []) {
            if (b.name) usedSounds.add(b.name);
            for (const t of b.try ?? []) usedSounds.add(t);
          }
          for (const s of soundRes.data.sfx ?? []) {
            if (s.name) usedSounds.add(s.name);
            for (const t of s.try ?? []) usedSounds.add(t);
          }
        }
        for (const v of timingRes?.data?.velocity ?? []) {
          if (v.music) usedSounds.add(v.music);
        }
        for (const key of Object.keys(conf.soundSources ?? {})) usedSounds.add(key);

        for (const rel of listFilesRecursive(sfxDir)) {
          const ext = extname(rel).toLowerCase();
          if (![".wav", ".mp3", ".ogg", ".flac", ".m4a"].includes(ext)) continue;
          const stem = rel.slice(0, -ext.length);
          const baseStem = stem.split("/").at(-1);
          if (!usedSounds.has(stem) && !usedSounds.has(baseStem)) {
            const relFromRoot = `${sfxDirRel.replaceAll("\\", "/")}/${rel}`;
            unused.sounds.push(relFromRoot);
            if (shouldApply) {
              rmSync(assertInsideDir(ctx.projectDir, relFromRoot, "Unused sound"), { force: true });
              removedCount++;
            }
          }
        }
      }

      if (cats.has("luts")) {
        const lutsDir = assertInsideDir(ctx.projectDir, "public/studio-luts", "LUT directory");
        const usedLuts = new Set();
        for (const it of adjRes?.data?.items ?? []) {
          if (it.grade?.lut?.url) usedLuts.add(it.grade.lut.url);
        }
        for (const s of Array.isArray(shotsRes?.data) ? shotsRes.data : []) {
          if (s.adjust?.lut?.url) usedLuts.add(s.adjust.lut.url);
        }
        for (const rel of listFilesRecursive(lutsDir)) {
          const url = `/studio-luts/${rel}`;
          if (!usedLuts.has(url)) {
            const relFromRoot = `public/studio-luts/${rel}`;
            unused.luts.push(relFromRoot);
            if (shouldApply) {
              rmSync(assertInsideDir(ctx.projectDir, relFromRoot, "Unused LUT"), { force: true });
              removedCount++;
            }
          }
        }
      }

      if (cats.has("presets")) {
        const presetsDir = assertInsideDir(ctx.projectDir, ".studio/presets", "Presets directory");
        const usedPresets = new Set();
        if (textRes?.data?.preset) usedPresets.add(textRes.data.preset);
        for (const it of textRes?.data?.items ?? []) {
          if (it.preset) usedPresets.add(it.preset);
        }
        const lightKeys = Array.isArray(lightsRes?.data)
          ? lightsRes.data
          : (lightsRes?.data?.keys ?? []);
        for (const k of lightKeys) {
          if (k.preset) usedPresets.add(k.preset);
        }
        for (const rel of listFilesRecursive(presetsDir)) {
          if (!rel.endsWith(".json")) continue;
          const id = rel.slice(0, -5);
          if (!usedPresets.has(id)) {
            const relFromRoot = `.studio/presets/${rel}`;
            unused.presets.push(relFromRoot);
            if (shouldApply) {
              rmSync(assertInsideDir(ctx.projectDir, relFromRoot, "Unused preset"), { force: true });
              removedCount++;
            }
          }
        }
      }

      if (cats.has("emptyTracks")) {
        if (soundRes?.exists && Array.isArray(soundRes.data?.tracks)) {
          const used = new Set([
            ...(soundRes.data.beds ?? []).map((b) => b.track).filter(Boolean),
            ...(soundRes.data.sfx ?? []).map((s) => s.track).filter(Boolean),
          ]);
          const empties = soundRes.data.tracks.filter((t) => !used.has(t.id));
          for (const t of empties) unused.emptyTracks.push({ doc: "sound", track: t.id });
          if (shouldApply && empties.length) {
            const next = structuredClone(soundRes.data);
            next.tracks = next.tracks.filter((t) => used.has(t.id));
            await ctx.write("sound", soundRes.version, next);
            changed.push("sound");
            removedCount += empties.length;
          }
        }
        for (const [docName, res] of [
          ["text", textRes],
          ["adjustment", adjRes],
        ]) {
          if (!res?.exists || !isPlainObject(res.data?.tracks)) continue;
          const used = new Set((res.data.items ?? []).map((it) => String(it.track ?? 0)));
          const empties = Object.keys(res.data.tracks).filter((k) => !used.has(k));
          for (const k of empties) unused.emptyTracks.push({ doc: docName, track: k });
          if (shouldApply && empties.length) {
            const next = structuredClone(res.data);
            for (const k of empties) delete next.tracks[k];
            await ctx.write(docName, res.version, next);
            changed.push(docName);
            removedCount += empties.length;
          }
        }
      }

      return {
        changed,
        result: {
          applied: shouldApply,
          unused,
          removedCount,
        },
      };
    },
  });

  registry.register({
    id: "edit.label",
    namespace: "edit",
    summary: "Assign a semantic label and/or color tag to targeted timeline item(s)",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      list: { type: "string", enum: ["beds", "sfx"] },
      label: { type: "string" },
      color: { type: "string" },
    },
    async run(params, ctx) {
      if (params.label === undefined && params.color === undefined) {
        throw new UsageError("edit.label requires at least one of label or color");
      }
      const lane = resolveDocName(params.lane, ctx.projectDir);
      if (lane === "cam" && params.color !== undefined && !CAM_COLORS.has(params.color)) {
        throw new UsageError(
          `cam color must be one of [${[...CAM_COLORS].join(", ")}], got ${JSON.stringify(params.color)}`,
        );
      }
      const got = await ctx.readOrDefault(lane);
      const doc = structuredClone(got.data);
      const arr =
        lane === "lights"
          ? Array.isArray(doc)
            ? doc
            : (doc.keys ?? [])
          : lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "markers"
            ? Array.isArray(doc)
              ? doc
              : (doc.items ?? [])
            : lane === "sound"
              ? (doc[params.list ?? "beds"] ?? [])
              : Array.isArray(doc)
                ? doc
                : null;
      if (!arr) throw new UsageError(`edit.label does not support lane "${lane}"`);
      const targets = selectTargetsInArray(arr, {
        ...params,
        getSpan: () => ({ from: 0, to: 0 }),
      });
      if (!targets.length) throw new OpError("No matching items found for edit.label", "NOT_FOUND");
      for (const i of targets) {
        if (params.label !== undefined) arr[i].label = params.label;
        if (params.color !== undefined) arr[i].color = params.color;
      }
      await ctx.write(lane, got.version, doc);
      return {
        changed: [lane],
        result: {
          lane,
          updated: targets.length,
          label: params.label ?? null,
          color: params.color ?? null,
        },
      };
    },
  });

  registry.register({
    id: "clip.enable",
    namespace: "clip",
    summary: "Non-destructively enable, disable, or toggle items using each lane's runtime-honored field",
    effect: "write",
    rangePair: true,
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      enabled: { type: "boolean" },
      list: { type: "string", enum: ["beds", "sfx"] },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const lane = resolveDocName(params.lane, ctx.projectDir);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : undefined;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : undefined;
      const got = await ctx.readOrDefault(lane);
      const doc = structuredClone(got.data);

      let arr;
      if (lane === "cam" || lane === "shots") arr = Array.isArray(doc) ? doc : [];
      else if (lane === "lights") arr = Array.isArray(doc) ? doc : (doc.keys ?? []);
      else if (lane === "text" || lane === "adjustment" || lane === "openfilm") arr = doc.items ?? [];
      else if (lane === "sound") arr = doc[params.list ?? "beds"] ?? [];
      else if (lane === "timing") arr = doc.velocity ?? [];
      else throw new UsageError(`clip.enable does not support lane "${lane}"`);

      const targets = selectTargetsInArray(arr, {
        ...params,
        from,
        to,
        getSpan: (it, i) => {
          if (lane === "shots") return { from: it.t, to: arr[i + 1]?.t ?? Infinity };
          if (lane === "cam" || lane === "lights") return { from: it.t, to: it.t + 1e-6 };
          if (lane === "sound" && params.list === "sfx") {
            return { from: it.at, to: it.at + (it.length ?? 1e-6) };
          }
          return { from: it.from, to: it.to };
        },
      });
      if (!targets.length) throw new OpError("No matching items found for clip.enable", "NOT_FOUND");

      const updated = [];
      for (const i of targets) {
        const cur = effectiveEnabledOf(lane, arr[i]);
        const nextVal = params.enabled !== undefined ? params.enabled : !cur;
        const field = setEnabledOnItem(lane, arr[i], nextVal);
        updated.push({ id: arr[i].id ?? null, index: i, enabled: nextVal, field });
      }
      await ctx.write(lane, got.version, doc);
      return { changed: [lane], result: { lane, updated } };
    },
  });

  registry.register({
    id: "clip.automateToSequence",
    namespace: "clip",
    summary: "Batch-assemble shots, openfilm overlays, SFX, or text sequentially or snapped onto markers/beats",
    effect: "write",
    params: {
      lane: { type: "string", enum: ["shots", "openfilm", "sfx", "text"], required: true },
      items: { type: "array", required: true },
      placement: { type: "string", enum: ["sequential", "markers", "beats"], default: "sequential" },
      stillDuration: { type: "number", default: 2 },
      overlap: { type: "number", default: 0 },
      transition: { type: "object" },
      from: { type: "time", default: 0 },
      track: { type: ["number", "string"] },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!params.items.length) throw new UsageError("items must be a non-empty array");
      if (!(params.stillDuration > 0)) throw new UsageError("stillDuration must be > 0");
      const startAt = round6(await ctx.resolveTime(params.from, params.clock));
      const overlap = Math.max(0, params.overlap ?? 0);

      let anchors = [];
      if (params.placement === "markers") {
        const mRes = await ctx.read("markers").catch(() => null);
        const list = Array.isArray(mRes?.data) ? mRes.data : (mRes?.data?.items ?? []);
        anchors = list
          .map((m) => m.from ?? m.t ?? 0)
          .filter((t) => t >= startAt - 1e-9)
          .sort((a, b) => a - b);
      } else if (params.placement === "beats") {
        const edit = readEditConfig(ctx.projectDir);
        const soundRes = await ctx.read("sound").catch(() => null);
        const timingRes = await ctx.read("timing").catch(() => null);
        const beatSet = new Set();
        for (const b of Object.values(edit.beats ?? {})) {
          if (typeof b?.at === "number" && b.at >= startAt - 1e-9) beatSet.add(round6(b.at));
        }
        for (const bed of soundRes?.data?.beds ?? []) {
          for (const t of bed.beats ?? []) {
            if (t >= startAt - 1e-9) beatSet.add(round6(t));
          }
        }
        for (const vel of timingRes?.data?.velocity ?? []) {
          for (const t of vel.beats ?? []) {
            if (t >= startAt - 1e-9) beatSet.add(round6(t));
          }
        }
        anchors = [...beatSet].sort((a, b) => a - b);
      }

      const spans = [];
      let cursor = startAt;
      for (let i = 0; i < params.items.length; i++) {
        const raw = params.items[i];
        const obj = isPlainObject(raw) ? raw : {};
        const dur = obj.duration ?? params.stillDuration;
        let itemFrom;
        let itemTo;
        if (params.placement !== "sequential" && anchors[i] !== undefined) {
          itemFrom = round6(anchors[i]);
          itemTo =
            anchors[i + 1] !== undefined && anchors[i + 1] > itemFrom + MIN_SEG
              ? round6(anchors[i + 1])
              : round6(itemFrom + dur);
        } else {
          itemFrom = round6(Math.max(0, cursor));
          itemTo = round6(itemFrom + dur);
          cursor = Math.max(itemFrom + MIN_SEG, itemTo - overlap);
        }
        spans.push({ from: itemFrom, to: itemTo, raw, obj });
      }

      const createdIds = [];
      if (params.lane === "shots") {
        const got = await ctx.readOrDefault("shots");
        const rows = sortShots(structuredClone(got.data ?? []));
        for (let i = 0; i < spans.length; i++) {
          const sp = spans[i];
          const id = sp.obj.id ?? randomUUID();
          createdIds.push(id);
          const name = typeof sp.raw === "string" ? sp.raw : (sp.obj.name ?? `Shot ${rows.length + 1}`);
          const entry = {
            ...sp.obj,
            id,
            t: sp.from,
            name,
            ...(i > 0 && params.transition && !sp.obj.transition
              ? { transition: structuredClone(params.transition) }
              : {}),
          };
          delete entry.duration;
          const dupIdx = rows.findIndex((r) => Math.abs(r.t - entry.t) < 1e-4);
          if (dupIdx >= 0) rows[dupIdx] = entry;
          else rows.push(entry);
        }
        await ctx.write("shots", got.version, sortShots(rows));
        return {
          changed: ["shots"],
          result: {
            lane: "shots",
            placement: params.placement,
            createdIds,
            count: createdIds.length,
            spans: spans.map(({ from, to }) => ({ from, to })),
          },
        };
      }

      if (params.lane === "openfilm") {
        const got = await ctx.readOrDefault("openfilm");
        const doc = structuredClone(got.data ?? { items: [] });
        for (const sp of spans) {
          const id = sp.obj.id ?? randomUUID();
          createdIds.push(id);
          const asset = typeof sp.raw === "string" ? sp.raw : sp.obj.asset;
          if (!asset) throw new UsageError("openfilm items require an asset string");
          const entry = {
            ...sp.obj,
            id,
            asset,
            from: sp.from,
            to: sp.to,
            ...(params.track !== undefined && sp.obj.track === undefined
              ? { track: Number(params.track) }
              : {}),
          };
          delete entry.duration;
          doc.items.push(entry);
        }
        await ctx.write("openfilm", got.version, doc);
        return {
          changed: ["openfilm"],
          result: {
            lane: "openfilm",
            placement: params.placement,
            createdIds,
            count: createdIds.length,
            spans: spans.map(({ from, to }) => ({ from, to })),
          },
        };
      }

      if (params.lane === "sfx") {
        const got = await ctx.readOrDefault("sound");
        const doc = structuredClone(got.data ?? { beds: [], sfx: [] });
        for (const sp of spans) {
          const id = sp.obj.id ?? randomUUID();
          createdIds.push(id);
          const name = typeof sp.raw === "string" ? sp.raw : sp.obj.name;
          if (!name) throw new UsageError("sfx items require a sound name");
          const entry = {
            ...sp.obj,
            id,
            name,
            at: sp.from,
            gain: sp.obj.gain ?? -6,
            ...(sp.obj.duration !== undefined ? { length: sp.obj.duration } : {}),
            ...(params.track !== undefined && sp.obj.track === undefined
              ? { track: String(params.track) }
              : {}),
          };
          delete entry.duration;
          doc.sfx.push(entry);
        }
        await ctx.write("sound", got.version, doc);
        return {
          changed: ["sound"],
          result: {
            lane: "sfx",
            placement: params.placement,
            createdIds,
            count: createdIds.length,
            spans: spans.map(({ from, to }) => ({ from, to })),
          },
        };
      }

      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data ?? { items: [] });
      for (const sp of spans) {
        const id = sp.obj.id ?? randomUUID();
        createdIds.push(id);
        const text = typeof sp.raw === "string" ? sp.raw : (sp.obj.text ?? "");
        const entry = {
          ...sp.obj,
          id,
          kind: sp.obj.kind ?? "text",
          text,
          from: sp.from,
          to: sp.to,
          ...(params.track !== undefined && sp.obj.track === undefined
            ? { track: Number(params.track) }
            : {}),
        };
        delete entry.duration;
        const effKind = entry.kind ?? (entry.preset || doc.preset ? "text" : doc.defaults?.kind);
        if (effKind === "text" && entry.preset === undefined && !doc.preset && entry.read !== false && !entry.at) {
          const hasLocked = PRESET_LOCKED_STYLE_KEYS.some(
            (k) => entry[k] !== undefined || doc.defaults?.[k] !== undefined,
          );
          entry.preset = hasLocked ? null : DEFAULT_TEXT_PRESET;
        }
        doc.items.push(entry);
      }
      await ctx.write("text", got.version, doc);
      return {
        changed: ["text"],
        result: {
          lane: "text",
          placement: params.placement,
          createdIds,
          count: createdIds.length,
          spans: spans.map(({ from, to }) => ({ from, to })),
        },
      };
    },
  });

  registry.register({
    id: "clip.speedDuration",
    namespace: "clip",
    summary: "Solve exact playback rate from target duration or speedPct on sound clips or timing ranges",
    effect: "write",
    rangePair: true,
    params: {
      lane: { type: "string", enum: ["sound", "timing"], required: true },
      id: { type: "string" },
      index: { type: "number" },
      list: { type: "string", enum: ["beds", "sfx"] },
      from: { type: "time" },
      to: { type: "time" },
      duration: { type: "number" },
      speedPct: { type: "number" },
      ripple: { type: "boolean", default: false },
      reverse: { type: "boolean" },
      maintainPitch: { type: "boolean" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (
        params.duration === undefined &&
        params.speedPct === undefined &&
        params.reverse === undefined &&
        params.maintainPitch === undefined
      ) {
        throw new UsageError("Specify duration, speedPct, reverse, or maintainPitch");
      }
      if (params.duration !== undefined && !(params.duration > 0)) {
        throw new UsageError("duration must be > 0");
      }
      if (params.speedPct !== undefined && !(params.speedPct > 0)) {
        throw new UsageError("speedPct must be > 0");
      }

      if (params.lane === "sound") {
        const got = await ctx.readOrDefault("sound");
        const doc = structuredClone(got.data ?? { beds: [], sfx: [] });
        const found = findSoundClip(doc, params);
        if (!found) throw new OpError("Sound clip not found", "NOT_FOUND");
        const { clip, list } = found;
        const isBed = list === "beds";
        const oldDur = isBed
          ? round6(clip.to - clip.from)
          : round6(clip.length ?? probeClipDuration(ctx.projectDir, clip.name) ?? 1);
        const curRate = clip.rate ?? 1;
        const sourceSpan = oldDur * curRate;

        let rate = curRate;
        let newDur = oldDur;
        if (params.duration !== undefined) {
          newDur = round6(params.duration);
          rate = round6(sourceSpan / newDur);
        } else if (params.speedPct !== undefined) {
          rate = round6(params.speedPct / 100);
          newDur = round6(sourceSpan / rate);
        }
        if (rate < 0.1 || rate > 10) {
          throw new UsageError(`Computed rate ${rate} is outside supported range [0.1, 10]`);
        }

        const oldTo = isBed ? clip.to : round6(clip.at + oldDur);
        clip.rate = rate;
        if (isBed) clip.to = round6(clip.from + newDur);
        else clip.length = newDur;
        if (params.reverse !== undefined) clip.reverse = params.reverse;
        if (params.maintainPitch !== undefined) clip.changePitch = !params.maintainPitch;

        const delta = round6(newDur - oldDur);
        if (params.ripple && isBed && delta !== 0) {
          for (const b of doc.beds ?? []) {
            if (b === clip) continue;
            if (b.from >= oldTo - 1e-9) {
              b.from = round6(Math.max(0, b.from + delta));
              b.to = round6(b.to + delta);
            }
          }
          for (const s of doc.sfx ?? []) {
            if (s.at >= oldTo - 1e-9) s.at = round6(Math.max(0, s.at + delta));
          }
        }
        await ctx.write("sound", got.version, doc);
        return {
          changed: ["sound"],
          result: {
            lane: "sound",
            id: clip.id ?? null,
            oldDuration: oldDur,
            newDuration: newDur,
            rate,
            speedPct: round6(rate * 100),
            reverse: Boolean(clip.reverse),
            maintainPitch: !clip.changePitch,
          },
        };
      }

      const got = await ctx.readOrDefault("timing");
      const timing = structuredClone(got.data ?? {});
      let from;
      let to;
      if (params.from !== undefined && params.to !== undefined) {
        from = round6(await ctx.resolveTime(params.from, params.clock));
        to = round6(await ctx.resolveTime(params.to, params.clock));
      } else if (params.index !== undefined) {
        const sp = (timing.speeds ?? [])[params.index];
        if (!sp) throw new OpError(`Speed index ${params.index} not found`, "NOT_FOUND");
        from = sp.from;
        to = sp.to;
      } else {
        throw new UsageError("timing lane requires from & to or index");
      }
      if (to <= from) throw new UsageError("clip.speedDuration requires to > from");
      const oldDur = round6(to - from);
      const rate =
        params.duration !== undefined
          ? round6(oldDur / params.duration)
          : params.speedPct !== undefined
            ? round6(params.speedPct / 100)
            : 1;
      if (rate < 0.1 || rate > 10) {
        throw new UsageError(`Computed rate ${rate} is outside supported range [0.1, 10]`);
      }
      timing.speeds = replaceSpeed(timing.speeds ?? [], from, to, { rate });
      await ctx.write("timing", got.version, timing);
      return {
        changed: ["timing"],
        result: {
          lane: "timing",
          from,
          to,
          oldDuration: oldDur,
          newDuration: round6(oldDur / rate),
          rate,
          speedPct: round6(rate * 100),
        },
      };
    },
  });

  registry.register({
    id: "clip.frameHold",
    namespace: "clip",
    summary: "Splice an exact pose hold segment [at, at+duration] with motion:'hold' into cam and/or keys/*",
    effect: "write",
    params: {
      lanes: { type: ["array", "string"], default: ["cam"] },
      at: { type: "time", required: true },
      duration: { type: "number", required: true },
      ripple: { type: "boolean", default: true },
      marker: { type: "boolean", default: true },
      markerName: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!(params.duration > 0)) throw new UsageError("clip.frameHold requires duration > 0");
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      const end = round6(at + params.duration);
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const changed = [];
      const createdIds = [];

      for (const lane of lanes) {
        if (lane === "cam") {
          const got = await ctx.readOrDefault("cam");
          const rows = sortCamKeys(structuredClone(got.data ?? []));
          const pose = sampleCamPoseHelper(rows, at);
          if (!pose) throw new OpError("Camera timeline is empty", "NOT_FOUND");
          const shifted = rows
            .filter((k) => Math.abs(k.t - at) > 1e-6)
            .map((k) =>
              params.ripple && k.t > at + 1e-6 ? { ...k, t: round6(k.t + params.duration) } : k,
            );
          const idStart = randomUUID();
          const idEnd = randomUUID();
          createdIds.push(idStart, idEnd);
          const startKey = {
            id: idStart,
            t: at,
            p: pose.p,
            l: pose.l,
            ...(pose.fov !== undefined ? { fov: pose.fov } : {}),
            ...(pose.mm !== undefined ? { mm: pose.mm } : {}),
            motion: "hold",
          };
          const endKey = {
            id: idEnd,
            t: end,
            p: structuredClone(pose.p),
            l: structuredClone(pose.l),
            ...(pose.fov !== undefined ? { fov: pose.fov } : {}),
            ...(pose.mm !== undefined ? { mm: pose.mm } : {}),
          };
          await ctx.write("cam", got.version, sortCamKeys([...shifted, startKey, endKey]));
          changed.push("cam");
        } else if (lane.startsWith("keys/")) {
          const got = await ctx.read(lane).catch(() => null);
          if (!got?.exists) continue;
          const res = spliceHoldInTimedTree(got.data, at, params.duration, params.ripple);
          if (res.added > 0) {
            await ctx.write(lane, got.version, res.data);
            changed.push(lane);
          }
        }
      }

      let markerId = null;
      if (params.marker) {
        const got = await ctx.readOrDefault("markers");
        const isArr = Array.isArray(got.data);
        const items = structuredClone(isArr ? got.data : (got.data.items ?? []));
        if (params.ripple) {
          for (const m of items) {
            const mf = m.from ?? m.t ?? 0;
            if (mf > at + 1e-6) {
              if (m.t !== undefined) m.t = round6(m.t + params.duration);
              if (m.from !== undefined) m.from = round6(m.from + params.duration);
              if (m.to !== undefined) m.to = round6(m.to + params.duration);
            }
          }
        }
        markerId = randomUUID();
        items.push({
          id: markerId,
          t: at,
          to: end,
          duration: params.duration,
          name: params.markerName ?? "Frame Hold",
          kind: "segmentation",
        });
        await ctx.write("markers", got.version, isArr ? items : { ...got.data, items });
        changed.push("markers");
      }

      return {
        changed,
        result: { at, duration: params.duration, end, lanes, createdIds, markerId },
      };
    },
  });

  registry.register({
    id: "timeline.nudge",
    namespace: "timeline",
    summary: "Nudge selected items across lanes by frames, beats, seconds, or trackDelta with collision report",
    effect: "write",
    params: {
      lanes: { type: ["array", "string"], required: true },
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      list: { type: "string", enum: ["beds", "sfx"] },
      deltaFrames: { type: "number" },
      deltaBeats: { type: "number" },
      deltaSeconds: { type: "number" },
      trackDelta: { type: "number", default: 0 },
      fps: { type: "number", default: 30 },
      bpm: { type: "number" },
    },
    async run(params, ctx) {
      if (!(params.fps > 0)) throw new UsageError("fps must be > 0");
      if (
        params.deltaFrames === undefined &&
        params.deltaBeats === undefined &&
        params.deltaSeconds === undefined &&
        !params.trackDelta
      ) {
        throw new UsageError("Specify deltaFrames, deltaBeats, deltaSeconds, or trackDelta");
      }
      let bpm = params.bpm;
      if (params.deltaBeats !== undefined && bpm === undefined) {
        const sRes = await ctx.read("sound").catch(() => null);
        bpm = sRes?.data?.beds?.find((b) => typeof b.bpm === "number" && b.bpm > 0)?.bpm ?? 120;
      }
      const delta = round6(
        (params.deltaSeconds ?? 0) +
          (params.deltaFrames !== undefined ? params.deltaFrames / params.fps : 0) +
          (params.deltaBeats !== undefined ? params.deltaBeats * (60 / bpm) : 0),
      );
      const trackDelta = Math.trunc(params.trackDelta ?? 0);
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const changed = [];
      const overwritten = [];
      let movedCount = 0;

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const doc = structuredClone(got.data);

        if (lane === "cam" || lane === "shots" || lane === "lights") {
          const isArr = Array.isArray(doc);
          const arr = lane === "lights" && !isArr ? (doc.keys ?? []) : doc;
          const targets = selectTargetsInArray(arr, {
            ...params,
            getSpan: () => ({ from: 0, to: 0 }),
          });
          for (const i of targets) {
            const nt = round6(arr[i].t + delta);
            if (nt < 0) throw new OpError(`Nudge moves ${lane}[${i}] below 0`, "NEGATIVE_TIME");
            arr[i].t = nt;
            movedCount++;
          }
          if (targets.length) {
            const sorted =
              lane === "cam"
                ? sortCamKeys(arr)
                : lane === "shots"
                  ? sortShots(arr)
                  : arr.sort((a, b) => a.t - b.t);
            await ctx.write(
              lane,
              got.version,
              lane === "lights" && !isArr ? { ...doc, keys: sorted } : sorted,
            );
            changed.push(lane);
          }
          continue;
        }

        if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
          const arr = doc.items ?? [];
          const targets = selectTargetsInArray(arr, {
            ...params,
            getSpan: (it) => ({ from: it.from, to: it.to }),
          });
          const movedItems = [];
          for (const i of targets) {
            const it = arr[i];
            const nf = round6(it.from + delta);
            const nt = round6(it.to + delta);
            if (nf < 0) throw new OpError(`Nudge moves ${lane}[${i}] below 0`, "NEGATIVE_TIME");
            it.from = nf;
            it.to = nt;
            if (trackDelta !== 0) it.track = Math.max(0, (it.track ?? 0) + trackDelta);
            movedItems.push(it);
            movedCount++;
          }
          if (movedItems.length) {
            const res = resolveSpanOverwrites(lane, arr, movedItems, {
              defaultTrack: 0,
              skipSet: new Set(movedItems),
            });
            overwritten.push(...res.overwritten);
            doc.items = res.items;
            await ctx.write(lane, got.version, doc);
            changed.push(lane);
          }
          continue;
        }

        if (lane === "sound") {
          const listName = params.list ?? "beds";
          const arr = doc[listName] ?? [];
          const isBed = listName === "beds";
          const targets = selectTargetsInArray(arr, {
            ...params,
            getSpan: (it) =>
              isBed ? { from: it.from, to: it.to } : { from: it.at, to: it.at + (it.length ?? 0) },
          });
          const trackIds = (doc.tracks ?? []).map((t) => t.id);
          const movedItems = [];
          for (const i of targets) {
            const it = arr[i];
            if (isBed) {
              const nf = round6(it.from + delta);
              const nt = round6(it.to + delta);
              if (nf < 0) throw new OpError(`Nudge moves sound.beds[${i}] below 0`, "NEGATIVE_TIME");
              it.from = nf;
              it.to = nt;
            } else {
              const na = round6(it.at + delta);
              if (na < 0) throw new OpError(`Nudge moves sound.sfx[${i}] below 0`, "NEGATIVE_TIME");
              it.at = na;
            }
            if (trackDelta !== 0 && trackIds.length) {
              const curIdx = Math.max(0, trackIds.indexOf(it.track));
              const nextIdx = Math.max(0, Math.min(trackIds.length - 1, curIdx + trackDelta));
              it.track = trackIds[nextIdx];
            }
            movedItems.push(it);
            movedCount++;
          }
          if (movedItems.length) {
            if (isBed) {
              const res = resolveSpanOverwrites("sound", arr, movedItems, {
                defaultTrack: "",
                adjustAudioStart: true,
                skipSet: new Set(movedItems),
              });
              overwritten.push(...res.overwritten);
              doc.beds = res.items;
            }
            await ctx.write("sound", got.version, doc);
            changed.push("sound");
          }
        }
      }

      return { changed, result: { delta, trackDelta, movedCount, overwritten } };
    },
  });

  registry.register({
    id: "timeline.rateStretch",
    namespace: "timeline",
    summary: "Stretch an in or out edge of a sound clip or timing speed range, solving exact playback rate",
    effect: "write",
    params: {
      lane: { type: "string", enum: ["sound", "timing"], required: true },
      id: { type: "string" },
      index: { type: "number" },
      list: { type: "string", enum: ["beds", "sfx"] },
      edge: { type: "string", enum: ["in", "out"], default: "out" },
      to: { type: "time" },
      delta: { type: "number" },
      ripple: { type: "boolean", default: false },
      maintainPitch: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.to === undefined && params.delta === undefined) {
        throw new UsageError("timeline.rateStretch requires either to or delta");
      }
      const targetTime =
        params.to !== undefined ? round6(await ctx.resolveTime(params.to, params.clock)) : undefined;

      if (params.lane === "sound") {
        const got = await ctx.readOrDefault("sound");
        const doc = structuredClone(got.data ?? { beds: [], sfx: [] });
        const found = findSoundClip(doc, params);
        if (!found) throw new OpError("Sound clip not found", "NOT_FOUND");
        const { clip, list } = found;
        const isBed = list === "beds";
        const curFrom = isBed ? clip.from : clip.at;
        const curTo = isBed
          ? clip.to
          : round6(clip.at + (clip.length ?? probeClipDuration(ctx.projectDir, clip.name) ?? 1));
        const oldDur = round6(curTo - curFrom);
        const srcDur = oldDur * (clip.rate ?? 1);
        const newFrom =
          params.edge === "in"
            ? (targetTime ?? round6(curFrom + params.delta))
            : curFrom;
        const newTo =
          params.edge === "out"
            ? (targetTime ?? round6(curTo + params.delta))
            : curTo;
        if (newFrom < 0 || newTo <= newFrom + MIN_SEG - 1e-9) {
          throw new UsageError(`Invalid stretched span [${newFrom}, ${newTo}]`);
        }
        const newDur = round6(newTo - newFrom);
        const rate = round6(srcDur / newDur);
        if (rate < 0.1 || rate > 10) {
          throw new UsageError(`Computed rate ${rate} is outside supported range [0.1, 10]`);
        }
        if (isBed) {
          clip.from = newFrom;
          clip.to = newTo;
        } else {
          clip.at = newFrom;
          clip.length = newDur;
        }
        clip.rate = rate;
        clip.changePitch = !params.maintainPitch;
        const delta = round6(newTo - curTo);
        if (params.ripple && isBed && params.edge === "out" && delta !== 0) {
          for (const b of doc.beds ?? []) {
            if (b === clip) continue;
            if (b.from >= curTo - 1e-9) {
              b.from = round6(Math.max(0, b.from + delta));
              b.to = round6(b.to + delta);
            }
          }
        }
        await ctx.write("sound", got.version, doc);
        return {
          changed: ["sound"],
          result: {
            lane: "sound",
            edge: params.edge,
            from: newFrom,
            to: newTo,
            oldDuration: oldDur,
            newDuration: newDur,
            rate,
          },
        };
      }

      const got = await ctx.readOrDefault("timing");
      const timing = structuredClone(got.data ?? {});
      const arr = timing.speeds ?? [];
      const idx = params.index ?? 0;
      if (!arr[idx]) throw new OpError(`Speed index ${idx} not found`, "NOT_FOUND");
      const sp = arr[idx];
      const oldDur = round6(sp.to - sp.from);
      const oldRate = sp.rate ?? 1;
      const newFrom =
        params.edge === "in" ? (targetTime ?? round6(sp.from + params.delta)) : sp.from;
      const newTo =
        params.edge === "out" ? (targetTime ?? round6(sp.to + params.delta)) : sp.to;
      if (newFrom < 0 || newTo <= newFrom + MIN_SEG - 1e-9) {
        throw new UsageError(`Invalid stretched speed span [${newFrom}, ${newTo}]`);
      }
      const newDur = round6(newTo - newFrom);
      const rate = round6((oldDur * oldRate) / newDur);
      if (rate < 0.1 || rate > 10) {
        throw new UsageError(`Computed rate ${rate} is outside supported range [0.1, 10]`);
      }
      arr[idx] = { ...sp, from: newFrom, to: newTo, rate };
      timing.speeds = arr.sort((a, b) => a.from - b.from);
      await ctx.write("timing", got.version, timing);
      return {
        changed: ["timing"],
        result: {
          lane: "timing",
          edge: params.edge,
          from: newFrom,
          to: newTo,
          oldDuration: oldDur,
          newDuration: newDur,
          rate,
        },
      };
    },
  });

  registry.register({
    id: "timeline.setTrack",
    namespace: "timeline",
    summary: "Uniformly set lock, mute/hidden, solo, name, role, or color on a sound, text, or adjustment track",
    effect: "write",
    params: {
      doc: { type: "string", enum: ["sound", "text", "adjustment"], required: true },
      track: { type: ["string", "number"], required: true },
      lock: { type: "boolean" },
      mute: { type: "boolean" },
      hidden: { type: "boolean" },
      solo: { type: "boolean" },
      name: { type: "string" },
      role: { type: "string" },
      color: { type: "string" },
    },
    async run(params, ctx) {
      const docName = resolveDocName(params.doc, ctx.projectDir);
      const trackKey = String(params.track);
      const got = await ctx.readOrDefault(docName);
      const doc = structuredClone(got.data);

      if (docName === "sound") {
        doc.tracks ??= [];
        let entry = doc.tracks.find((t) => t.id === trackKey);
        if (!entry) {
          entry = { id: trackKey, name: params.name ?? trackKey };
          doc.tracks.push(entry);
        }
        if (params.lock !== undefined) entry.lock = params.lock;
        if (params.mute !== undefined) entry.mute = params.mute;
        else if (params.hidden !== undefined) entry.mute = params.hidden;
        if (params.solo !== undefined) entry.solo = params.solo;
        if (params.name !== undefined) entry.name = params.name;
        if (params.role !== undefined) entry.role = params.role;
        if (params.color !== undefined) entry.color = params.color;
        await ctx.write("sound", got.version, doc);
        return { changed: ["sound"], result: { doc: "sound", track: trackKey, state: entry } };
      }

      if (docName === "text" && !/^\d+$/.test(trackKey)) {
        throw new UsageError(`text track key must be a non-negative integer, got "${trackKey}"`);
      }
      doc.tracks ??= {};
      const entry = { ...doc.tracks[trackKey] };
      if (params.lock !== undefined) entry.lock = params.lock;
      if (params.hidden !== undefined) entry.hidden = params.hidden;
      else if (params.mute !== undefined) entry.hidden = params.mute;
      if (params.solo !== undefined) entry.solo = params.solo;
      if (params.name !== undefined) entry.name = params.name;
      if (params.color !== undefined) entry.color = params.color;
      doc.tracks[trackKey] = entry;
      await ctx.write(docName, got.version, doc);
      return { changed: [docName], result: { doc: docName, track: trackKey, state: entry } };
    },
  });

  registry.register({
    id: "trim.to",
    namespace: "trim",
    summary: "Trim or extend a clip/shot in or out edge to an explicit time or prev/next neighbor boundary",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      list: { type: "string", enum: ["beds", "sfx"] },
      edge: { type: "string", enum: ["in", "out"], required: true },
      at: { type: "time" },
      neighbor: { type: "string", enum: ["prev", "next"] },
      ripple: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.at === undefined && params.neighbor === undefined) {
        throw new UsageError("trim.to requires either at or neighbor (prev|next)");
      }
      return executeTrim(params, ctx, {
        computeTarget: async ({ prevBound, nextBound }) => {
          if (params.at !== undefined) {
            return ctx.resolveTime(params.at, params.clock);
          }
          if (params.neighbor === "prev") return prevBound;
          if (nextBound === null || !Number.isFinite(nextBound)) {
            throw new OpError("No next neighbor boundary found", "NOT_FOUND");
          }
          return nextBound;
        },
      });
    },
  });

  registry.register({
    id: "trim.nudge",
    namespace: "trim",
    summary: "Nudge a clip/shot in or out edge by deltaFrames or deltaSeconds with collision report",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      list: { type: "string", enum: ["beds", "sfx"] },
      edge: { type: "string", enum: ["in", "out"], required: true },
      deltaFrames: { type: "number" },
      deltaSeconds: { type: "number" },
      fps: { type: "number", default: 30 },
      ripple: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      if (!(params.fps > 0)) throw new UsageError("fps must be > 0");
      if (params.deltaFrames === undefined && params.deltaSeconds === undefined) {
        throw new UsageError("trim.nudge requires deltaFrames or deltaSeconds");
      }
      const delta = round6(
        (params.deltaSeconds ?? 0) +
          (params.deltaFrames !== undefined ? params.deltaFrames / params.fps : 0),
      );
      return executeTrim(params, ctx, {
        computeTarget: async ({ oldEdge }) => oldEdge + delta,
      });
    },
  });

  registry.register({
    id: "sequence.simplify",
    namespace: "sequence",
    summary: "Clean disabled items, empty tracks, gaps, effects, or build video/audio-only stems",
    effect: "write",
    params: {
      removeDisabled: { type: "boolean", default: false },
      removeEmptyTracks: { type: "boolean", default: false },
      closeGaps: { type: "boolean", default: false },
      compactTracks: { type: "boolean", default: false },
      removeEffects: { type: "boolean", default: false },
      removeText: { type: "boolean", default: false },
      keep: { type: "string", enum: ["both", "video", "audio"], default: "both" },
    },
    async run(params, ctx) {
      const stats = {
        removedDisabled: 0,
        removedEmptyTracks: 0,
        gapsClosed: 0,
        tracksCompacted: 0,
        removedEffects: 0,
        removedText: 0,
      };
      const changed = [];

      const [soundRes, textRes, adjRes, openRes, camRes, shotsRes, lightsRes, timingRes] =
        await Promise.all([
          ctx.read("sound").catch(() => null),
          ctx.read("text").catch(() => null),
          ctx.read("adjustment").catch(() => null),
          ctx.read("openfilm").catch(() => null),
          ctx.read("cam").catch(() => null),
          ctx.read("shots").catch(() => null),
          ctx.read("lights").catch(() => null),
          ctx.read("timing").catch(() => null),
        ]);

      if (soundRes?.exists && soundRes.data) {
        const doc = structuredClone(soundRes.data);
        let dirty = false;
        if (params.keep === "video") {
          if ((doc.beds?.length ?? 0) || (doc.sfx?.length ?? 0) || doc.voice) {
            doc.beds = [];
            doc.sfx = [];
            if (doc.voice) doc.voice = false;
            dirty = true;
          }
        }
        if (params.removeDisabled) {
          const b0 = (doc.beds ?? []).length;
          const s0 = (doc.sfx ?? []).length;
          doc.beds = (doc.beds ?? []).filter((b) => !b.muted);
          doc.sfx = (doc.sfx ?? []).filter((s) => !s.muted);
          const diff = b0 - doc.beds.length + (s0 - doc.sfx.length);
          if (diff > 0) {
            stats.removedDisabled += diff;
            dirty = true;
          }
        }
        if (params.removeEffects) {
          for (const clip of [...(doc.beds ?? []), ...(doc.sfx ?? [])]) {
            if (clip.filters || clip.reverb) {
              delete clip.filters;
              delete clip.reverb;
              stats.removedEffects++;
              dirty = true;
            }
          }
        }
        if (params.closeGaps && (doc.beds ?? []).length) {
          const gaps = findGapsInSpans(doc.beds.map((b) => ({ from: b.from, to: b.to })));
          for (let i = gaps.length - 1; i >= 0; i--) {
            const g = gaps[i];
            const shift = -(g.to - g.from);
            const res = applyRippleToDoc("sound", doc, g.to, shift);
            doc.beds = res.data.beds;
            doc.sfx = res.data.sfx;
            stats.gapsClosed++;
            dirty = true;
          }
        }
        if (params.removeEmptyTracks && Array.isArray(doc.tracks)) {
          const used = new Set([
            ...(doc.beds ?? []).map((b) => b.track).filter(Boolean),
            ...(doc.sfx ?? []).map((s) => s.track).filter(Boolean),
          ]);
          const before = doc.tracks.length;
          doc.tracks = doc.tracks.filter((t) => used.has(t.id));
          if (doc.tracks.length < before) {
            stats.removedEmptyTracks += before - doc.tracks.length;
            dirty = true;
          }
        }
        if (dirty) {
          await ctx.write("sound", soundRes.version, doc);
          changed.push("sound");
        }
      }

      const compactSpanItems = (items) => {
        const sorted = [...items].sort((a, b) => a.from - b.from || a.to - b.to);
        const ends = [];
        let moved = 0;
        for (const it of sorted) {
          let placedTrack = ends.findIndex((end) => end <= it.from + 1e-6);
          if (placedTrack < 0) {
            placedTrack = ends.length;
            ends.push(it.to);
          } else {
            ends[placedTrack] = it.to;
          }
          if ((it.track ?? 0) !== placedTrack) {
            it.track = placedTrack;
            moved++;
          }
        }
        return moved;
      };

      if (textRes?.exists && textRes.data) {
        const doc = structuredClone(textRes.data);
        let dirty = false;
        if (params.keep === "audio" || params.removeText) {
          const n = (doc.items ?? []).length;
          if (n > 0) {
            doc.items = [];
            stats.removedText += n;
            dirty = true;
          }
        }
        if (params.removeDisabled && (doc.items ?? []).length) {
          const before = doc.items.length;
          doc.items = doc.items.filter((it) => !it.hidden);
          if (doc.items.length < before) {
            stats.removedDisabled += before - doc.items.length;
            dirty = true;
          }
        }
        if (params.compactTracks && (doc.items ?? []).length) {
          const moved = compactSpanItems(doc.items);
          if (moved > 0) {
            stats.tracksCompacted += moved;
            dirty = true;
          }
        }
        if (params.closeGaps && (doc.items ?? []).length) {
          const gaps = findGapsInSpans(doc.items.map((it) => ({ from: it.from, to: it.to })));
          for (let i = gaps.length - 1; i >= 0; i--) {
            const g = gaps[i];
            const res = applyRippleToDoc("text", doc, g.to, -(g.to - g.from));
            doc.items = res.data.items;
            stats.gapsClosed++;
            dirty = true;
          }
        }
        if (params.removeEmptyTracks && isPlainObject(doc.tracks)) {
          const used = new Set((doc.items ?? []).map((it) => String(it.track ?? 0)));
          for (const k of Object.keys(doc.tracks)) {
            if (!used.has(k)) {
              delete doc.tracks[k];
              stats.removedEmptyTracks++;
              dirty = true;
            }
          }
        }
        if (dirty) {
          await ctx.write("text", textRes.version, doc);
          changed.push("text");
        }
      }

      if (adjRes?.exists && adjRes.data) {
        const doc = structuredClone(adjRes.data);
        let dirty = false;
        if (params.keep === "audio" || params.removeEffects) {
          const n = (doc.items ?? []).length;
          if (n > 0) {
            doc.items = [];
            stats.removedEffects += n;
            dirty = true;
          }
        }
        if (params.removeDisabled && (doc.items ?? []).length) {
          const before = doc.items.length;
          doc.items = doc.items.filter((it) => it.grade?.enabled !== false);
          if (doc.items.length < before) {
            stats.removedDisabled += before - doc.items.length;
            dirty = true;
          }
        }
        if (params.compactTracks && (doc.items ?? []).length) {
          const moved = compactSpanItems(doc.items);
          if (moved > 0) {
            stats.tracksCompacted += moved;
            dirty = true;
          }
        }
        if (params.removeEmptyTracks && isPlainObject(doc.tracks)) {
          const used = new Set((doc.items ?? []).map((it) => String(it.track ?? 0)));
          for (const k of Object.keys(doc.tracks)) {
            if (!used.has(k)) {
              delete doc.tracks[k];
              stats.removedEmptyTracks++;
              dirty = true;
            }
          }
        }
        if (dirty) {
          await ctx.write("adjustment", adjRes.version, doc);
          changed.push("adjustment");
        }
      }

      if (openRes?.exists && openRes.data) {
        const doc = structuredClone(openRes.data);
        let dirty = false;
        if (params.keep === "audio" || params.removeEffects) {
          const n = (doc.items ?? []).length;
          if (n > 0) {
            doc.items = [];
            stats.removedEffects += n;
            dirty = true;
          }
        }
        if (params.removeDisabled && (doc.items ?? []).length) {
          const before = doc.items.length;
          doc.items = doc.items.filter((it) => it.enabled !== false);
          if (doc.items.length < before) {
            stats.removedDisabled += before - doc.items.length;
            dirty = true;
          }
        }
        if (params.compactTracks && (doc.items ?? []).length) {
          const moved = compactSpanItems(doc.items);
          if (moved > 0) {
            stats.tracksCompacted += moved;
            dirty = true;
          }
        }
        if (dirty) {
          await ctx.write("openfilm", openRes.version, doc);
          changed.push("openfilm");
        }
      }

      if (params.removeDisabled && camRes?.exists && Array.isArray(camRes.data)) {
        const kept = camRes.data.filter((k, i) => i === 0 || !k.muted);
        if (kept.length < camRes.data.length) {
          stats.removedDisabled += camRes.data.length - kept.length;
          await ctx.write("cam", camRes.version, kept);
          changed.push("cam");
        }
      }

      if (shotsRes?.exists && Array.isArray(shotsRes.data)) {
        let rows = structuredClone(shotsRes.data);
        let dirty = false;
        if (params.removeDisabled) {
          const before = rows.length;
          rows = rows.filter((s, i) => i === 0 || s.enabled !== false);
          if (rows.length < before) {
            stats.removedDisabled += before - rows.length;
            dirty = true;
          }
        }
        if (params.removeEffects) {
          for (const s of rows) {
            if (s.adjust || s.anim) {
              delete s.adjust;
              delete s.anim;
              stats.removedEffects++;
              dirty = true;
            }
          }
        }
        if (dirty) {
          await ctx.write("shots", shotsRes.version, rows);
          changed.push("shots");
        }
      }

      if (params.removeDisabled && lightsRes?.exists && lightsRes.data) {
        const isArr = Array.isArray(lightsRes.data);
        const keys = isArr ? lightsRes.data : (lightsRes.data.keys ?? []);
        const kept = keys.filter((k) => k.enabled !== false);
        if (kept.length < keys.length) {
          stats.removedDisabled += keys.length - kept.length;
          await ctx.write(
            "lights",
            lightsRes.version,
            isArr ? kept : { ...lightsRes.data, keys: kept },
          );
          changed.push("lights");
        }
      }

      if (params.removeDisabled && timingRes?.exists && timingRes.data?.velocity?.length) {
        const next = structuredClone(timingRes.data);
        const before = next.velocity.length;
        next.velocity = next.velocity.filter((v) => v.enabled !== false);
        if (next.velocity.length < before) {
          stats.removedDisabled += before - next.velocity.length;
          await ctx.write("timing", timingRes.version, next);
          changed.push("timing");
        }
      }

      return { changed, result: { keep: params.keep, stats } };
    },
  });

  registry.register({
    id: "sequence.throughEdits",
    namespace: "sequence",
    summary: "Detect redundant continuous split seams in shots, sound beds, and text",
    effect: "read",
    params: {
      lanes: { type: ["array", "string"], default: ["shots", "sound", "text"] },
    },
    async run(params, ctx) {
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const throughEdits = [];
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        throughEdits.push(...detectThroughEditsForDoc(lane, got.data));
      }
      return { changed: [], result: { count: throughEdits.length, throughEdits } };
    },
  });

  registry.register({
    id: "sequence.joinThroughEdits",
    namespace: "sequence",
    summary: "Heal redundant continuous split seams at a specific time or across entire lanes",
    effect: "write",
    params: {
      lanes: { type: ["array", "string"], default: ["shots", "sound", "text"] },
      at: { type: "time" },
      all: { type: "boolean" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const targetAt =
        params.at !== undefined ? round6(await ctx.resolveTime(params.at, params.clock)) : undefined;
      const healAll = params.all ?? targetAt === undefined;
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const changed = [];
      const joined = [];

      const matchesSeam = (seam) => healAll || Math.abs(seam.at - targetAt) <= 0.05;

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        let doc = structuredClone(got.data);
        let laneJoined = 0;

        while (true) {
          const seams = detectThroughEditsForDoc(lane, doc).filter(matchesSeam);
          if (!seams.length) break;
          const s = seams[0];
          if (lane === "shots") {
            const rows = sortShots(doc);
            const left = rows[s.leftIndex];
            const right = rows[s.rightIndex];
            if (Array.isArray(right.hits) && right.hits.length) {
              left.hits = [...(left.hits ?? []), ...right.hits].sort((a, b) => a.t - b.t);
            }
            rows.splice(s.rightIndex, 1);
            doc = rows;
          } else if (lane === "sound") {
            const left = doc.beds[s.leftIndex];
            const right = doc.beds[s.rightIndex];
            left.to = right.to;
            left.fadeOut = right.fadeOut;
            doc.beds.splice(s.rightIndex, 1);
          } else if (lane === "text") {
            const left = doc.items[s.leftIndex];
            const right = doc.items[s.rightIndex];
            left.to = right.to;
            if (right.out !== undefined) left.out = right.out;
            doc.items.splice(s.rightIndex, 1);
          } else {
            break;
          }
          joined.push(s);
          laneJoined++;
        }

        if (laneJoined > 0) {
          await ctx.write(lane, got.version, doc);
          changed.push(lane);
        }
      }

      return { changed, result: { joinedCount: joined.length, joined } };
    },
  });

  registry.register({
    id: "sequence.duplicateFrames",
    namespace: "sequence",
    summary: "Detect repeated identical clip or source frame spans across sound, openfilm, and text",
    effect: "read",
    params: {
      lanes: { type: ["array", "string"], default: ["sound", "openfilm", "text"] },
    },
    async run(params, ctx) {
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const duplicates = [];

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        if (lane === "sound") {
          const beds = got.data?.beds ?? [];
          for (let i = 0; i < beds.length; i++) {
            for (let j = i + 1; j < beds.length; j++) {
              const a = beds[i];
              const b = beds[j];
              if (a.name !== b.name) continue;
              const aS = a.start ?? 0;
              const aE = round6(aS + (a.to - a.from) * (a.rate ?? 1));
              const bS = b.start ?? 0;
              const bE = round6(bS + (b.to - b.from) * (b.rate ?? 1));
              const ovFrom = Math.max(aS, bS);
              const ovTo = Math.min(aE, bE);
              if (ovTo > ovFrom + 1e-4) {
                duplicates.push({
                  doc: "sound",
                  asset: a.name,
                  overlapSource: { from: round6(ovFrom), to: round6(ovTo) },
                  items: [
                    { id: a.id ?? null, index: i, from: a.from, to: a.to, sourceFrom: aS, sourceTo: aE },
                    { id: b.id ?? null, index: j, from: b.from, to: b.to, sourceFrom: bS, sourceTo: bE },
                  ],
                });
              }
            }
          }
        } else if (lane === "openfilm") {
          const items = got.data?.items ?? [];
          for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
              const a = items[i];
              const b = items[j];
              if (a.asset !== b.asset) continue;
              const aS = a.offset ?? 0;
              const aE = round6(aS + (a.to - a.from) * (a.rate ?? 1));
              const bS = b.offset ?? 0;
              const bE = round6(bS + (b.to - b.from) * (b.rate ?? 1));
              const ovFrom = Math.max(aS, bS);
              const ovTo = Math.min(aE, bE);
              if (ovTo > ovFrom + 1e-4) {
                duplicates.push({
                  doc: "openfilm",
                  asset: a.asset,
                  overlapSource: { from: round6(ovFrom), to: round6(ovTo) },
                  items: [
                    { id: a.id ?? null, index: i, from: a.from, to: a.to, sourceFrom: aS, sourceTo: aE },
                    { id: b.id ?? null, index: j, from: b.from, to: b.to, sourceFrom: bS, sourceTo: bE },
                  ],
                });
              }
            }
          }
        } else if (lane === "text") {
          const items = got.data?.items ?? [];
          for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
              const a = items[i];
              const b = items[j];
              if (!a.text || a.text !== b.text) continue;
              duplicates.push({
                doc: "text",
                asset: a.text,
                items: [
                  { id: a.id ?? null, index: i, from: a.from, to: a.to },
                  { id: b.id ?? null, index: j, from: b.from, to: b.to },
                ],
              });
            }
          }
        }
      }

      return { changed: [], result: { count: duplicates.length, duplicates } };
    },
  });

  registry.register({
    id: "sequence.deleteTracks",
    namespace: "sequence",
    summary: 'Delete specified track IDs or all empty tracks (via "empty" sentinel) in sound, text, or adjustment',
    effect: "write",
    params: {
      doc: { type: "string", enum: ["sound", "text", "adjustment"], required: true },
      tracks: { type: ["array", "string"], required: true },
    },
    async run(params, ctx) {
      const docName = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(docName);
      const doc = structuredClone(got.data);
      const isEmptySentinel =
        params.tracks === "empty" ||
        (Array.isArray(params.tracks) && params.tracks.length === 1 && params.tracks[0] === "empty");
      const targetSet = isEmptySentinel
        ? null
        : new Set((Array.isArray(params.tracks) ? params.tracks : [params.tracks]).map(String));

      const deletedTracks = [];
      let removedItems = 0;

      if (docName === "sound") {
        const tracks = doc.tracks ?? [];
        const used = new Set([
          ...(doc.beds ?? []).map((b) => b.track).filter(Boolean),
          ...(doc.sfx ?? []).map((s) => s.track).filter(Boolean),
        ]);
        const keptTracks = [];
        for (const t of tracks) {
          const del = isEmptySentinel ? !used.has(t.id) : targetSet.has(t.id);
          if (del) deletedTracks.push(t.id);
          else keptTracks.push(t);
        }
        const delSet = new Set(deletedTracks);
        if (deletedTracks.length) {
          doc.tracks = keptTracks;
          const b0 = (doc.beds ?? []).length;
          const s0 = (doc.sfx ?? []).length;
          doc.beds = (doc.beds ?? []).filter((b) => !delSet.has(b.track));
          doc.sfx = (doc.sfx ?? []).filter((s) => !delSet.has(s.track));
          removedItems = b0 - doc.beds.length + (s0 - doc.sfx.length);
          await ctx.write("sound", got.version, doc);
        }
      } else {
        const trackMap = isPlainObject(doc.tracks) ? doc.tracks : {};
        const used = new Set((doc.items ?? []).map((it) => String(it.track ?? 0)));
        const keysToDelete = isEmptySentinel
          ? Object.keys(trackMap).filter((k) => !used.has(k))
          : [...targetSet];
        const delSet = new Set(keysToDelete);
        for (const k of keysToDelete) {
          if (Object.hasOwn(trackMap, k) || (!isEmptySentinel && used.has(k))) {
            delete trackMap[k];
            deletedTracks.push(k);
          }
        }
        if (deletedTracks.length) {
          if (isPlainObject(doc.tracks)) doc.tracks = trackMap;
          const before = (doc.items ?? []).length;
          doc.items = (doc.items ?? []).filter((it) => !delSet.has(String(it.track ?? 0)));
          removedItems = before - doc.items.length;
          await ctx.write(docName, got.version, doc);
        }
      }

      return {
        changed: deletedTracks.length ? [docName] : [],
        result: { doc: docName, deletedTracks, removedItems },
      };
    },
  });

  registry.register({
    id: "sequence.applyDefaultTransitions",
    namespace: "sequence",
    summary: "Batch-apply default transitions/fades from .studio/defaults.json across shots, sound, and text",
    effect: "write",
    rangePair: true,
    params: {
      lanes: { type: ["array", "string"], default: ["shots", "sound", "text"] },
      from: { type: "time" },
      to: { type: "time" },
      ids: { type: "array" },
      overwrite: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : undefined;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : undefined;
      const stored = readJsonSafe(
        assertInsideDir(ctx.projectDir, join(".studio", "defaults.json"), "Transition defaults"),
        {},
      );
      const nested = isPlainObject(stored)
        ? {
            ...(stored.transition?.fx !== undefined ? { fx: stored.transition.fx } : {}),
            ...(stored.transition?.len !== undefined ? { len: stored.transition.len } : {}),
            ...(stored.transition?.ease !== undefined ? { ease: stored.transition.ease } : {}),
            ...(stored.audio?.fadeIn !== undefined ? { audioFadeIn: stored.audio.fadeIn } : {}),
            ...(stored.audio?.fadeOut !== undefined ? { audioFadeOut: stored.audio.fadeOut } : {}),
            ...(stored.text?.in !== undefined ? { textIn: stored.text.in } : {}),
            ...(stored.text?.out !== undefined ? { textOut: stored.text.out } : {}),
          }
        : {};
      const defaults = {
        ...DEFAULT_TRANSITIONS,
        ...nested,
        ...(isPlainObject(stored) ? stored : {}),
      };
      const idSet = Array.isArray(params.ids) && params.ids.length ? new Set(params.ids) : null;
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const changed = [];
      let appliedCount = 0;

      const matchItem = (id, itemFrom, itemTo) => {
        if (idSet && !idSet.has(id)) return false;
        if (from !== undefined && to !== undefined) {
          if ((itemTo ?? itemFrom) < from - 1e-9 || itemFrom > to + 1e-9) return false;
        }
        return true;
      };

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        if (lane === "shots") {
          const rows = sortShots(structuredClone(got.data ?? []));
          let laneApplied = 0;
          for (let i = 1; i < rows.length; i++) {
            const s = rows[i];
            if (!matchItem(s.id, s.t, rows[i + 1]?.t ?? s.t)) continue;
            if (!s.transition || params.overwrite) {
              s.transition = {
                fx: defaults.fx,
                len: defaults.len,
                ...(defaults.ease ? { ease: defaults.ease } : {}),
              };
              laneApplied++;
            }
          }
          if (laneApplied) {
            await ctx.write("shots", got.version, rows);
            changed.push("shots");
            appliedCount += laneApplied;
          }
        } else if (lane === "sound") {
          const doc = structuredClone(got.data);
          let laneApplied = 0;
          for (const b of doc.beds ?? []) {
            if (!matchItem(b.id, b.from, b.to)) continue;
            let hit = false;
            if ((!(b.fadeIn > 0) || params.overwrite) && defaults.audioFadeIn > 0) {
              b.fadeIn = defaults.audioFadeIn;
              hit = true;
            }
            if ((!(b.fadeOut > 0) || params.overwrite) && defaults.audioFadeOut > 0) {
              b.fadeOut = defaults.audioFadeOut;
              hit = true;
            }
            if (hit) laneApplied++;
          }
          if (laneApplied) {
            await ctx.write("sound", got.version, doc);
            changed.push("sound");
            appliedCount += laneApplied;
          }
        } else if (lane === "text") {
          const doc = structuredClone(got.data);
          let laneApplied = 0;
          for (const it of doc.items ?? []) {
            if (!matchItem(it.id, it.from, it.to)) continue;
            let hit = false;
            if ((!it.in || params.overwrite) && defaults.textIn) {
              it.in = structuredClone(defaults.textIn);
              hit = true;
            }
            if ((!it.out || params.overwrite) && defaults.textOut) {
              it.out = structuredClone(defaults.textOut);
              hit = true;
            }
            if (hit) laneApplied++;
          }
          if (laneApplied) {
            await ctx.write("text", got.version, doc);
            changed.push("text");
            appliedCount += laneApplied;
          }
        }
      }

      return { changed, result: { appliedCount, defaults, lanes } };
    },
  });

  registry.register({
    id: "sequence.settings",
    namespace: "sequence",
    summary: "Update film aspect ratio, resolution, and fps with optional min(W1/W0,H1/H0) motion/text rescaling",
    effect: "write",
    params: {
      ratio: { type: "string", enum: ["16:9", "9:16"] },
      width: { type: "number" },
      height: { type: "number" },
      fps: { type: "number" },
      scaleMotion: { type: "boolean", default: true },
    },
    async run(params, ctx) {
      if (params.width !== undefined && !(params.width > 0)) {
        throw new UsageError("width must be > 0");
      }
      if (params.height !== undefined && !(params.height > 0)) {
        throw new UsageError("height must be > 0");
      }
      if (params.fps !== undefined && !(params.fps > 0)) {
        throw new UsageError("fps must be > 0");
      }

      const pkgPath = assertInsideDir(ctx.projectDir, "package.json", "Package config");
      const pkg = readJsonSafe(pkgPath, {}) ?? {};
      const studio = isPlainObject(pkg["live-studio"]) ? { ...pkg["live-studio"] } : {};
      const editPath = assertInsideDir(ctx.projectDir, "src/edit.json", "Edit config");
      const edit = readJsonSafe(editPath, null);

      const oldRatio = studio.ratio ?? "16:9";
      const [defW0, defH0] = sizeOf(oldRatio, 1920);
      const W0 = studio.width ?? defW0;
      const H0 = studio.height ?? defH0;
      const oldFps = studio.fps ?? edit?.fps ?? 30;

      const newRatio =
        params.ratio ??
        (params.width && params.height
          ? params.height > params.width
            ? "9:16"
            : "16:9"
          : oldRatio);
      const [defW1, defH1] = sizeOf(newRatio, 1920);
      const W1 = Math.round(params.width ?? defW1);
      const H1 = Math.round(params.height ?? defH1);
      const newFps = params.fps ?? oldFps;
      const scale = round6(Math.min(W1 / W0, H1 / H0));

      const changed = [];
      const rescaledDocs = [];

      if (params.scaleMotion && (W0 !== W1 || H0 !== H1)) {
        const textRes = await ctx.read("text").catch(() => null);
        if (textRes?.exists && textRes.data) {
          const doc = structuredClone(textRes.data);
          const rescaleStyle = (obj) => {
            if (!isPlainObject(obj)) return;
            if (obj.x !== undefined) obj.x = scaleCoord(obj.x, W0, W1, scale);
            if (obj.y !== undefined) obj.y = scaleCoord(obj.y, H0, H1, scale);
            if (typeof obj.size === "number") obj.size = Math.max(8, round6(obj.size * scale));
            if (isPlainObject(obj.stroke) && typeof obj.stroke.width === "number") {
              obj.stroke.width = round6(obj.stroke.width * scale);
            }
            if (isPlainObject(obj.shadow)) {
              if (typeof obj.shadow.blur === "number") obj.shadow.blur = round6(obj.shadow.blur * scale);
              if (typeof obj.shadow.x === "number") obj.shadow.x = round6(obj.shadow.x * scale);
              if (typeof obj.shadow.y === "number") obj.shadow.y = round6(obj.shadow.y * scale);
            }
            if (isPlainObject(obj.safeArea)) {
              for (const k of ["left", "right"]) {
                if (typeof obj.safeArea[k] === "number") {
                  obj.safeArea[k] = round6(Math.min(0.45, obj.safeArea[k] * (W0 / W1) * scale));
                }
              }
              for (const k of ["top", "bottom"]) {
                if (typeof obj.safeArea[k] === "number") {
                  obj.safeArea[k] = round6(Math.min(0.45, obj.safeArea[k] * (H0 / H1) * scale));
                }
              }
            }
          };
          if (doc.defaults) rescaleStyle(doc.defaults);
          for (const it of doc.items ?? []) rescaleStyle(it);
          await ctx.write("text", textRes.version, doc);
          changed.push("text");
          rescaledDocs.push("text");
        }

        const openRes = await ctx.read("openfilm").catch(() => null);
        if (openRes?.exists && openRes.data) {
          const doc = structuredClone(openRes.data);
          for (const it of doc.items ?? []) {
            if (it.x !== undefined) it.x = scaleCoord(it.x, W0, W1, scale);
            if (it.y !== undefined) it.y = scaleCoord(it.y, H0, H1, scale);
            if (typeof it.size === "number") {
              it.size = round6(Math.max(0.05, Math.min(4, it.size * scale)));
            }
            if (Array.isArray(it.elements)) {
              for (const el of it.elements) {
                if (Array.isArray(el.translate) && el.translate.length === 2) {
                  el.translate = [round6(el.translate[0] * scale), round6(el.translate[1] * scale)];
                }
                if (typeof el.scale === "number") el.scale = round6(el.scale * scale);
              }
            }
          }
          await ctx.write("openfilm", openRes.version, doc);
          changed.push("openfilm");
          rescaledDocs.push("openfilm");
        }
      }

      studio.ratio = newRatio;
      studio.width = W1;
      studio.height = H1;
      studio.fps = newFps;
      const nextPkg = { ...pkg, "live-studio": studio };
      const pkgChanged = !equalJson(pkg, nextPkg);
      if (pkgChanged) {
        if (!ctx.dryRun) atomicWriteJsonSync(pkgPath, nextPkg, { compact: false });
        changed.push("package.json");
      }
      if (edit && params.fps !== undefined && edit.fps !== newFps) {
        const nextEdit = { ...edit, fps: newFps };
        if (!ctx.dryRun) atomicWriteJsonSync(editPath, nextEdit, { compact: false });
        changed.push("src/edit.json");
      }

      return {
        changed,
        result: {
          before: { ratio: oldRatio, width: W0, height: H0, fps: oldFps },
          after: { ratio: newRatio, width: W1, height: H1, fps: newFps },
          scaleMotion: Boolean(params.scaleMotion),
          scaleFactor: scale,
          rescaledDocs,
        },
      };
    },
  });

  registry.register({
    id: "sequence.makeSubsequence",
    namespace: "sequence",
    summary: "Extract a [from, to] timeline span into a standalone rebased t=0 mini-film directory",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      outDir: { type: "string", required: true },
      lanes: { type: ["array", "string"] },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.outDir.includes("\0")) throw new UsageError("Invalid outDir path");
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("sequence.makeSubsequence requires to > from");
      const duration = round6(to - from);
      const absOut = assertInsideDir(
        ctx.projectDir,
        params.outDir,
        "Subsequence output directory",
      );
      if (absOut.toLowerCase() === ctx.projectDir.toLowerCase()) {
        throw new UsageError("outDir cannot be identical to the source projectDir");
      }

      const lanes = await resolveLanes(params.lanes, true, ctx);
      const pkg = readJsonSafe(join(ctx.projectDir, "package.json"), {}) ?? {};
      const edit = readEditConfig(ctx.projectDir);
      const filesToWrite = [];
      const counts = {};

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists) continue;
        const spec = typeof ctx.client.resolveDoc === "function" ? ctx.client.resolveDoc(lane) : null;
        const rel = spec?.rel ?? `src/timeline/${lane}.json`;
        const extracted = extractLaneSpan(lane, got.data, from, to);
        counts[lane] = extracted.count;

        let outData;
        if (lane === "cam") {
          const rows = extracted.data.length
            ? extracted.data
            : (() => {
                const pose = sampleCamPoseHelper(got.data, from);
                return pose ? [{ id: randomUUID(), t: 0, p: pose.p, l: pose.l }] : [];
              })();
          const idSet = new Set(rows.map((r) => r.id).filter(Boolean));
          outData = sortCamKeys(
            rows.map((r) => {
              if (typeof r.tailId === "string" && !idSet.has(r.tailId)) {
                const c = { ...r };
                delete c.tailId;
                delete c.keepTailOnMerge;
                return c;
              }
              return r;
            }),
          );
        } else if (lane === "shots") {
          const rows = extracted.data;
          if (!rows.length || rows[0].t > 1e-4) {
            const active = sortShots(got.data).findLast((s) => s.t <= from + 1e-9) ?? got.data[0];
            rows.unshift({
              ...(active ? structuredClone(active) : {}),
              id: randomUUID(),
              t: 0,
              hits: [],
            });
          }
          outData = sortShots(rows);
        } else if (lane === "lights") {
          outData = Array.isArray(got.data) ? extracted.data : { ...got.data, keys: extracted.data };
        } else if (lane === "text" || lane === "adjustment" || lane === "openfilm" || lane === "markers") {
          outData = Array.isArray(got.data)
            ? extracted.data
            : { ...got.data, items: extracted.data };
        } else if (lane === "sound") {
          outData = { ...got.data, beds: extracted.data.beds, sfx: extracted.data.sfx };
        } else {
          outData = extracted.data;
        }
        filesToWrite.push({ rel, data: outData });
      }

      const subPkg = {
        ...pkg,
        name: `${pkg.name ?? "film"}-subsequence`,
      };
      const subEdit = {
        ...edit,
        end: duration,
        voice: { ...(edit.voice ?? { edits: {}, warp: [] }), warp: [] },
        beats: Object.fromEntries(
          Object.entries(edit.beats ?? {})
            .filter(([, b]) => typeof b?.at === "number" && b.at >= from - 1e-9 && b.at <= to + 1e-9)
            .map(([k, b]) => [k, { ...b, at: round6(b.at - from) }]),
        ),
      };

      const writtenFiles = ["package.json", "src/edit.json", "src/scene.ts", ...filesToWrite.map((f) => f.rel)];
      if (!ctx.dryRun) {
        atomicWriteJsonSync(
          assertInsideDir(absOut, "package.json", "Subsequence package"),
          subPkg,
          { compact: false },
        );
        atomicWriteJsonSync(
          assertInsideDir(absOut, "src/edit.json", "Subsequence edit"),
          subEdit,
          { compact: false },
        );
        atomicWriteSync(
          assertInsideDir(absOut, "src/scene.ts", "Subsequence scene"),
          `export const DURATION = ${duration};\n`,
        );
        for (const f of filesToWrite) {
          atomicWriteJsonSync(assertInsideDir(absOut, f.rel, "Subsequence timeline"), f.data);
        }
      }

      return {
        changed: [],
        result: {
          outDir: absOut,
          from,
          to,
          duration,
          writtenFiles,
          counts,
        },
      };
    },
  });
};
