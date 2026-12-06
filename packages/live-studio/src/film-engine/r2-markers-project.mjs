import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { normalizeLightsDoc } from "film-stage/lights-meta";

import { chunksOf, frameCountOf, RATIOS, ratioOf, sizeOf, spanOf } from "../frame.ts";
import { atomicWriteSync } from "../safe-fs.mjs";
import { openSound } from "../sound.mjs";
import { compileTiming } from "../timing.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { warp } from "../warp.mjs";
import { assertSafeJsonValue, isPlainObject, OpError, resolveTime, stripBom, UsageError } from "./args.mjs";
import { decodeAudioPcm, mixdownChannels, planBeatRemix, rmsEnvelopeDb } from "./audio-dsp.mjs";
import { readEditConfig, readPackageConfig, resolveDocName } from "./registry.mjs";

const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
const MAX_PALETTE_SWATCHES = 64;

const MARKER_KINDS = ["comment", "chapter", "segmentation", "webLink", "flashCue"];
const MARKER_PRESET_COLORS = new Map([
  ["amber", "#f59e0b"],
  ["blue", "#3b82f6"],
  ["green", "#10b981"],
  ["pink", "#ec4899"],
  ["red", "#ef4444"],
  ["yellow", "#eab308"],
  ["cyan", "#06b6d4"],
  ["purple", "#8b5cf6"],
]);

const PRESET_KINDS = new Set(["cam", "lights", "adjust", "text", "audio"]);

const BUILTIN_EXPORT_PRESETS = {
  "draft-720p": {
    name: "draft-720p",
    target: "draft",
    res: 720,
    fps: 30,
    chunkSec: 30,
    samples: 1,
    description: "Fast 720p draft preview render",
    builtin: true,
  },
  "yt-shorts-1080": {
    name: "yt-shorts-1080",
    target: "final",
    ratio: "9:16",
    res: 1080,
    fps: 30,
    chunkSec: 30,
    samples: 8,
    description: "Vertical 9:16 1080x1920 Shorts upload profile",
    builtin: true,
  },
  "yt-1440p": {
    name: "yt-1440p",
    target: "final",
    res: 1440,
    fps: 30,
    chunkSec: 30,
    samples: 8,
    description: "Standard 1440p final upload profile",
    builtin: true,
  },
  "yt-4k": {
    name: "yt-4k",
    target: "final",
    res: 2160,
    fps: 30,
    chunkSec: 30,
    samples: 8,
    description: "4K 2160p high-bitrate final upload profile",
    builtin: true,
  },
  "fast-span": {
    name: "fast-span",
    target: "clip",
    res: 720,
    fps: 30,
    chunkSec: 30,
    samples: 1,
    description: "Fast 720p span clip check",
    builtin: true,
  },
  "poster-4k": {
    name: "poster-4k",
    target: "poster",
    res: 2160,
    fps: 30,
    chunkSec: 30,
    samples: 8,
    description: "Single-frame lossless 4K poster still",
    builtin: true,
  },
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const assertSafeKey = (key, label = "key") => {
  const s = String(key ?? "");
  if (!s || FORBIDDEN_KEYS.has(s)) {
    throw new UsageError(`Forbidden ${label} "${key}"`);
  }
  return s;
};

const sanitizeSlug = (name, label = "name") => {
  const clean = String(name ?? "").trim();
  if (
    !/^[A-Za-z0-9_.-]{1,80}$/.test(clean) ||
    clean === "." ||
    clean === ".." ||
    FORBIDDEN_KEYS.has(clean)
  ) {
    throw new UsageError(`Invalid ${label} "${name}": use letters, digits, _, ., -`);
  }
  return clean;
};

const normalizeHex = (raw) => {
  if (typeof raw !== "string") throw new UsageError("Color hex must be a string");
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, a, b, c] = trimmed.toUpperCase();
    return `#${a}${a}${b}${b}${c}${c}`;
  }
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  throw new UsageError(`Invalid hex color "${raw}": expected #RGB or #RRGGBB`);
};

const readJsonSafe = (filePath, fallback) => {
  if (!existsSync(filePath)) return fallback;
  const raw = JSON.parse(stripBom(readFileSync(filePath, "utf8")));
  assertSafeJsonValue(raw, 0, filePath);
  return raw;
};

const writeJsonFile = (filePath, data, dryRun) => {
  assertSafeJsonValue(data, 0, filePath);
  if (dryRun) return;
  mkdirSync(dirname(filePath), { recursive: true });
  atomicWriteSync(filePath, JSON.stringify(data, null, 2) + "\n");
};

const studioFile = (projectDir, rel) => assertInsideDir(projectDir, join(".studio", rel), rel);

const normalizeMarkerColorWithPalette = (color, projectDir) => {
  if (color === undefined) return undefined;
  if (typeof color !== "string") throw new UsageError("Marker color must be a string");
  const trimmed = color.trim();
  const lower = trimmed.toLowerCase();
  if (MARKER_PRESET_COLORS.has(lower)) return MARKER_PRESET_COLORS.get(lower);
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return normalizeHex(trimmed);
  const pal = readJsonSafe(studioFile(projectDir, "palette.json"), { swatches: [] });
  const hit = (pal.swatches ?? []).find((s) => s.name?.toLowerCase() === lower);
  if (hit?.hex) return hit.hex;
  throw new UsageError(
    `Invalid marker color "${color}": use #RRGGBB, a preset [${[...MARKER_PRESET_COLORS.keys()].join(", ")}], or a palette swatch`,
  );
};

const readMarkersItems = (data) =>
  structuredClone(Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : []);

const writeMarkersItems = async (ctx, got, items) => {
  const sorted = [...items].sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
  const nextDoc = Array.isArray(got.data) ? sorted : { ...got.data, items: sorted };
  await ctx.write("markers", got.version, nextDoc);
  return sorted;
};

const detectOnsetBeatsFallback = (audioPath) => {
  const pcm = decodeAudioPcm(audioPath, { mono: true, maxDurationS: 300 });
  const mono = mixdownChannels(pcm.channelData);
  const hopS = 0.02;
  const env = rmsEnvelopeDb([mono], pcm.sampleRate, hopS, 0.04);
  const peaks = [];
  for (let i = 1; i < env.length - 1; i++) {
    const prev = env[i - 1];
    const cur = env[i];
    const next = env[i + 1];
    const preFloor = env[Math.max(0, i - 3)];
    if (cur > -36 && cur >= prev && cur >= next && cur > preFloor + 3) {
      const t = round6(i * hopS);
      if (!peaks.length || t - peaks.at(-1) >= 0.18) peaks.push(t);
    }
  }
  return { bpm: null, beats: peaks };
};

const extractBeatsFromFile = (audioPath) => {
  try {
    const res = planBeatRemix(audioPath, 10);
    if (Array.isArray(res?.beats) && res.beats.length) {
      return { bpm: res.bpm ?? null, beats: res.beats.map(round6) };
    }
  } catch {}
  return detectOnsetBeatsFallback(audioPath);
};

const collectSpanItemsForSelection = async (lane, params, ctx) => {
  const canonical = resolveDocName(lane, ctx.projectDir);
  const got = await ctx.readOrDefault(canonical);
  const bundle = await ctx.loadTimingBundle();
  const idSet = Array.isArray(params.ids) ? new Set(params.ids) : null;
  const idxSet = Array.isArray(params.indices) ? new Set(params.indices) : null;
  const hasFrom = params.from !== undefined;
  const hasTo = params.to !== undefined;
  const fromFilter = hasFrom ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
  const toFilter = hasTo ? await ctx.resolveTime(params.to, params.clock) : Infinity;

  const matches = (item, i, s, e) => {
    if (idSet && !idSet.has(item.id)) return false;
    if (idxSet && !idxSet.has(i)) return false;
    if (hasFrom || hasTo) {
      if (e > s ? e <= fromFilter + 1e-9 || s >= toFilter - 1e-9 : s < fromFilter - 1e-9 || s > toFilter + 1e-9) {
        return false;
      }
    }
    return true;
  };

  const out = [];
  if (canonical === "shots") {
    const rows = Array.isArray(got.data) ? got.data : [];
    for (let i = 0; i < rows.length; i++) {
      const s = rows[i].t ?? 0;
      const e = rows[i + 1]?.t ?? bundle.duration ?? s;
      if (matches(rows[i], i, s, e)) {
        out.push({ from: s, to: Math.max(s, e), label: rows[i].name ?? `Shot ${i + 1}` });
      }
    }
  } else if (canonical === "cam") {
    const rows = Array.isArray(got.data) ? got.data : [];
    for (let i = 0; i < rows.length; i++) {
      const s = rows[i].t ?? 0;
      if (matches(rows[i], i, s, s)) out.push({ from: s, to: s, label: rows[i].id ?? `Cam ${i}` });
    }
  } else if (canonical === "lights") {
    const keys = normalizeLightsDoc(got.data).keys;
    for (let i = 0; i < keys.length; i++) {
      const s = keys[i].t ?? 0;
      if (matches(keys[i], i, s, s)) {
        out.push({ from: s, to: s, label: keys[i].preset ?? keys[i].id ?? `Light ${i}` });
      }
    }
  } else if (canonical === "text" || canonical === "adjustment" || canonical === "openfilm") {
    const items = got.data?.items ?? [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (matches(it, i, it.from, it.to)) {
        out.push({ from: it.from, to: it.to, label: it.name ?? it.text ?? it.asset ?? `${canonical}[${i}]` });
      }
    }
  } else if (canonical === "sound") {
    const beds = got.data?.beds ?? [];
    for (let i = 0; i < beds.length; i++) {
      const b = beds[i];
      if (matches(b, i, b.from, b.to)) out.push({ from: b.from, to: b.to, label: b.name });
    }
    const sfx = got.data?.sfx ?? [];
    for (let i = 0; i < sfx.length; i++) {
      const s = sfx[i];
      const e = s.at + (s.length ?? 0);
      if (matches(s, i, s.at, e)) out.push({ from: s.at, to: e, label: s.name });
    }
  } else {
    throw new UsageError(`Unsupported lane "${lane}" for markers.markSelection`);
  }
  return out;
};

const rebaseTimedTree = (val, from, to) => {
  if (Array.isArray(val)) {
    if (val.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      const dur = round6(to - from);
      const inSpan = val
        .filter((k) => k.t >= from - 1e-6 && k.t <= to + 1e-6)
        .map((k) => ({ ...structuredClone(k), t: round6(Math.max(0, Math.min(dur, k.t - from))) }));
      if (!inSpan.length && val.length) {
        const before = val.findLast((k) => k.t < from);
        if (before) inSpan.push({ ...structuredClone(before), t: 0 });
      }
      return inSpan;
    }
    return val.map((v) => rebaseTimedTree(v, from, to));
  }
  if (isPlainObject(val)) {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = rebaseTimedTree(v, from, to);
    }
    return out;
  }
  return val;
};

const rebaseSpanItems = (items, from, to) => {
  const dur = round6(to - from);
  const out = [];
  for (const it of items ?? []) {
    if ((it.to ?? 0) <= from + 1e-6 || (it.from ?? 0) >= to - 1e-6) continue;
    const nf = round6(Math.max(0, it.from - from));
    const nt = round6(Math.min(dur, it.to - from));
    if (nt > nf + 1e-6) {
      out.push({ ...structuredClone(it), from: nf, to: nt });
    }
  }
  return out;
};

const presetDirOf = (projectDir, dirOverride, kind) => {
  const base = dirOverride
    ? assertInsideDir(projectDir, dirOverride, "Presets directory")
    : assertInsideDir(projectDir, ".studio/presets", "Presets directory");
  return kind ? join(base, kind) : base;
};

const scaleTextPresetSpatial = (data, fromRatio, toRatio) => {
  if (!fromRatio || !toRatio || fromRatio === toRatio) return data;
  const [w0, h0] = fromRatio === "9:16" ? [1080, 1920] : [1920, 1080];
  const [w1, h1] = toRatio === "9:16" ? [1080, 1920] : [1920, 1080];
  const k = Math.min(w1 / w0, h1 / h0);
  if (!Array.isArray(data)) return data;
  return data.map((it) => {
    const copy = structuredClone(it);
    if (typeof copy.size === "number") copy.size = Math.max(12, Math.round(copy.size * k));
    return copy;
  });
};

const TEMPLATE_DOCS = [
  "shots",
  "cam",
  "lights",
  "text",
  "adjustment",
  "openfilm",
  "sound",
  "timing",
  "markers",
];

const readExportPresetsStore = (projectDir) =>
  readJsonSafe(studioFile(projectDir, "export-presets.json"), { presets: {} });

const writeExportPresetsStore = (projectDir, store, dryRun) =>
  writeJsonFile(studioFile(projectDir, "export-presets.json"), store, dryRun);

export const registerR2MarkersProjectCommands = (registry) => {
  registry.register({
    id: "markers.markSelection",
    namespace: "markers",
    summary: "Create point or range marker(s) spanning selected items in a timeline lane",
    effect: "write",
    params: {
      lane: { type: "string", required: true },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      name: { type: "string" },
      comment: { type: "string" },
      color: { type: "string", default: "cyan" },
      kind: { type: "string", enum: MARKER_KINDS, default: "segmentation" },
      perItem: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const spans = await collectSpanItemsForSelection(params.lane, params, ctx);
      if (!spans.length) {
        throw new OpError(`No items matched in lane "${params.lane}"`, "NOT_FOUND");
      }
      const color = normalizeMarkerColorWithPalette(params.color, ctx.projectDir);
      const got = await ctx.readOrDefault("markers");
      const items = readMarkersItems(got.data);
      const added = [];

      if (params.perItem) {
        for (const s of spans) {
          const dur = round6(Math.max(0, s.to - s.from));
          const m = {
            id: randomUUID(),
            t: round6(s.from),
            ...(dur > 0 ? { duration: dur } : {}),
            name: params.name ?? s.label,
            kind: params.kind,
            ...(params.comment !== undefined ? { comment: params.comment } : {}),
            ...(color !== undefined ? { color } : {}),
            meta: { source: "selection", lane: params.lane },
          };
          items.push(m);
          added.push(m);
        }
      } else {
        const minFrom = round6(Math.min(...spans.map((s) => s.from)));
        const maxTo = round6(Math.max(...spans.map((s) => s.to)));
        const dur = round6(Math.max(0, maxTo - minFrom));
        const m = {
          id: randomUUID(),
          t: minFrom,
          ...(dur > 0 ? { duration: dur } : {}),
          name: params.name ?? `${params.lane} (${spans.length})`,
          kind: params.kind,
          ...(params.comment !== undefined ? { comment: params.comment } : {}),
          ...(color !== undefined ? { color } : {}),
          meta: { source: "selection", lane: params.lane, count: spans.length },
        };
        items.push(m);
        added.push(m);
      }

      await writeMarkersItems(ctx, got, items);
      return { changed: ["markers"], result: { created: added.length, markers: added } };
    },
  });

  registry.register({
    id: "markers.fromShots",
    namespace: "markers",
    summary: "Populate chapter/cue markers from shots.json",
    effect: "write",
    params: {
      color: { type: "string", default: "blue" },
      kind: { type: "string", enum: MARKER_KINDS, default: "chapter" },
      prefix: { type: "string", default: "" },
      includeDuration: { type: "boolean", default: true },
      replace: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const shotsGot = await ctx.readOrDefault("shots");
      const shots = Array.isArray(shotsGot.data) ? shotsGot.data : [];
      if (!shots.length) throw new OpError("No shots found in shots.json", "EMPTY");
      const bundle = await ctx.loadTimingBundle();
      const color = normalizeMarkerColorWithPalette(params.color, ctx.projectDir);

      const markersGot = await ctx.readOrDefault("markers");
      let items = readMarkersItems(markersGot.data);
      if (params.replace) {
        items = items.filter((m) => m.meta?.source !== "shots");
      }
      const added = [];
      for (let i = 0; i < shots.length; i++) {
        const sh = shots[i];
        const nextT = shots[i + 1]?.t ?? bundle.duration;
        const dur = params.includeDuration ? round6(Math.max(0, nextT - sh.t)) : 0;
        const m = {
          id: randomUUID(),
          t: round6(sh.t),
          ...(dur > 0 ? { duration: dur } : {}),
          name: `${params.prefix}${sh.name ?? `Shot ${i + 1}`}`,
          kind: params.kind,
          ...(color ? { color } : {}),
          meta: { source: "shots", shotIndex: i, ...(sh.id ? { shotId: sh.id } : {}) },
        };
        items.push(m);
        added.push(m);
      }
      await writeMarkersItems(ctx, markersGot, items);
      return { changed: ["markers"], result: { created: added.length, markers: added } };
    },
  });

  registry.register({
    id: "markers.fromBeats",
    namespace: "markers",
    summary: "Populate flashCue markers from an audio file, audio.json clip beats, or edit.json beats",
    effect: "write",
    params: {
      audioPath: { type: "string" },
      beatClip: { type: "string" },
      source: { type: "string", enum: ["audio", "edit"], default: "audio" },
      from: { type: "time" },
      to: { type: "time" },
      every: { type: "number", default: 1 },
      namePrefix: { type: "string", default: "Beat " },
      color: { type: "string", default: "pink" },
      kind: { type: "string", enum: MARKER_KINDS, default: "flashCue" },
      replace: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!Number.isInteger(params.every) || params.every < 1) {
        throw new UsageError("every must be an integer >= 1");
      }
      const fromFilter =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const toFilter =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;

      let beatTimes = [];
      let detectedBpm = null;

      if (params.audioPath) {
        const absAudio = assertInsideDir(ctx.projectDir, params.audioPath, "audioPath");
        if (!existsSync(absAudio)) {
          throw new OpError(`Audio file not found: "${params.audioPath}"`, "NOT_FOUND");
        }
        const detected = extractBeatsFromFile(absAudio);
        beatTimes = detected.beats;
        detectedBpm = detected.bpm;
      } else if (params.beatClip) {
        const soundGot = await ctx.readOrDefault("sound");
        const allClips = [...(soundGot.data?.beds ?? []), ...(soundGot.data?.sfx ?? [])];
        const clip = allClips.find(
          (c) => c.id === params.beatClip || c.name === params.beatClip,
        );
        if (!clip) {
          throw new OpError(`Audio clip "${params.beatClip}" not found`, "NOT_FOUND");
        }
        detectedBpm = clip.bpm ?? null;
        if (Array.isArray(clip.beats) && clip.beats.length) {
          beatTimes = clip.beats;
        } else {
          const conf = readPackageConfig(ctx.projectDir);
          const soundSvc = openSound(ctx.projectDir, conf);
          const file = soundSvc.fileOf(clip.name);
          if (!file) {
            throw new OpError(`Audio file for "${clip.name}" not found`, "NOT_FOUND");
          }
          const detected = extractBeatsFromFile(file);
          const offset = clip.from ?? clip.at ?? 0;
          const endBound = clip.to ?? (clip.length ? offset + clip.length : Infinity);
          beatTimes = detected.beats
            .map((t) => round6(offset + t - (clip.start ?? 0)))
            .filter((t) => t >= offset - 1e-6 && t <= endBound + 1e-6);
          detectedBpm = detected.bpm ?? detectedBpm;
        }
      } else if (params.source === "edit") {
        const edit = readEditConfig(ctx.projectDir);
        beatTimes = Object.values(edit.beats ?? {})
          .map((b) => b?.at)
          .filter((t) => typeof t === "number" && Number.isFinite(t));
      } else {
        const soundGot = await ctx.readOrDefault("sound");
        const fromClips = [...(soundGot.data?.beds ?? []), ...(soundGot.data?.sfx ?? [])].flatMap(
          (c) => (Array.isArray(c.beats) ? c.beats : []),
        );
        if (fromClips.length) {
          beatTimes = fromClips;
        } else {
          const edit = readEditConfig(ctx.projectDir);
          beatTimes = Object.values(edit.beats ?? {})
            .map((b) => b?.at)
            .filter((t) => typeof t === "number" && Number.isFinite(t));
        }
      }

      const filtered = [...new Set(beatTimes)]
        .filter((t) => Number.isFinite(t) && t >= fromFilter - 1e-6 && t <= toFilter + 1e-6)
        .sort((a, b) => a - b)
        .filter((_, idx) => idx % params.every === 0);

      if (!filtered.length) {
        throw new OpError("No beats found to mark", "EMPTY");
      }

      const color = normalizeMarkerColorWithPalette(params.color, ctx.projectDir);
      const markersGot = await ctx.readOrDefault("markers");
      let items = readMarkersItems(markersGot.data);
      if (params.replace) {
        items = items.filter((m) => m.meta?.source !== "beats");
      }

      const added = filtered.map((t, i) => ({
        id: randomUUID(),
        t: round6(t),
        name: `${params.namePrefix}${i + 1}`,
        kind: params.kind,
        ...(color ? { color } : {}),
        meta: { source: "beats", beatIndex: i },
      }));
      items.push(...added);
      await writeMarkersItems(ctx, markersGot, items);
      return {
        changed: ["markers"],
        result: { created: added.length, bpm: detectedBpm, markers: added },
      };
    },
  });

  registry.register({
    id: "markers.fromPauses",
    namespace: "markers",
    summary: "Detect speech pauses in voice_map.json >= minPause and create range markers",
    effect: "write",
    params: {
      voiceMapPath: { type: "string" },
      minPause: { type: "number", default: 0.45 },
      namePrefix: { type: "string", default: "Pause " },
      color: { type: "string", default: "amber" },
      kind: { type: "string", enum: MARKER_KINDS, default: "segmentation" },
      replace: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      if (!Number.isFinite(params.minPause) || params.minPause <= 0) {
        throw new UsageError("minPause must be a positive number");
      }
      const vmPath = params.voiceMapPath
        ? assertInsideDir(ctx.projectDir, params.voiceMapPath, "voiceMapPath")
        : assertInsideDir(ctx.projectDir, "renders/live/voice_map.json", "voiceMapPath");
      if (!existsSync(vmPath)) {
        throw new OpError(`voice_map.json not found at "${vmPath}"`, "NOT_FOUND");
      }
      const vm = readJsonSafe(vmPath, {});
      const edit = readEditConfig(ctx.projectDir);
      const voiceWarp = edit.voice?.warp ?? [];
      const rawWords = Array.isArray(vm.lines)
        ? vm.lines.flatMap((l) => (Array.isArray(l.words) ? l.words : []))
        : Array.isArray(vm.words)
          ? vm.words
          : [];
      const words = rawWords
        .filter((w) => w && Number.isFinite(w.s) && Number.isFinite(w.e))
        .map((w) => ({
          s: warp(voiceWarp, w.s, 0, 1),
          e: warp(voiceWarp, w.e, 0, 1),
        }))
        .sort((a, b) => a.s - b.s);
      if (words.length < 2) {
        throw new OpError("Need at least 2 aligned words to detect pauses", "EMPTY");
      }

      const color = normalizeMarkerColorWithPalette(params.color, ctx.projectDir);
      const markersGot = await ctx.readOrDefault("markers");
      let items = readMarkersItems(markersGot.data);
      if (params.replace) {
        items = items.filter((m) => m.meta?.source !== "pauses");
      }

      const added = [];
      for (let i = 0; i < words.length - 1; i++) {
        const gap = round6(words[i + 1].s - words[i].e);
        if (gap >= params.minPause - 1e-9) {
          const m = {
            id: randomUUID(),
            t: round6(words[i].e),
            duration: gap,
            name: `${params.namePrefix}${gap.toFixed(2)}s`,
            kind: params.kind,
            ...(color ? { color } : {}),
            meta: { source: "pauses", gapSec: gap },
          };
          items.push(m);
          added.push(m);
        }
      }
      await writeMarkersItems(ctx, markersGot, items);
      return { changed: ["markers"], result: { created: added.length, markers: added } };
    },
  });

  registry.register({
    id: "project.notes.get",
    namespace: "project",
    summary: "Read the film's persistent continuity bible and production notes (.studio/project-notes.json)",
    effect: "read",
    params: {
      section: { type: "string" },
    },
    async run(params, ctx) {
      const file = studioFile(ctx.projectDir, "project-notes.json");
      const doc = readJsonSafe(file, { bible: "", sections: {}, notes: [], updatedAt: null });
      if (params.section) {
        const section = assertSafeKey(params.section, "section");
        const content =
          doc.sections && Object.hasOwn(doc.sections, section) ? doc.sections[section] : null;
        return {
          result: {
            file,
            section,
            content,
            updatedAt: doc.updatedAt ?? null,
          },
        };
      }
      return { result: { file, ...doc } };
    },
  });

  registry.register({
    id: "project.notes.set",
    namespace: "project",
    summary: "Update the film's continuity bible or section notes (.studio/project-notes.json)",
    effect: "write",
    params: {
      bible: { type: "string" },
      text: { type: "string" },
      section: { type: "string" },
      note: { type: "string" },
      tags: { type: "array" },
      append: { type: "boolean", default: false },
      extra: { type: "object" },
    },
    async run(params, ctx) {
      const file = studioFile(ctx.projectDir, "project-notes.json");
      const doc = readJsonSafe(file, { bible: "", sections: {}, notes: [], updatedAt: null });
      doc.sections ??= {};
      doc.notes ??= [];

      const mainText = params.bible ?? (params.section ? undefined : params.text);
      if (mainText !== undefined) {
        doc.bible = params.append && doc.bible ? `${doc.bible}\n${mainText}` : mainText;
      }
      if (params.section) {
        const section = assertSafeKey(params.section, "section");
        const val = params.text ?? params.note ?? "";
        const prev = Object.hasOwn(doc.sections, section) ? doc.sections[section] : "";
        doc.sections[section] = params.append && prev ? `${prev}\n${val}` : val;
      } else if (params.note !== undefined) {
        doc.notes.push({
          id: randomUUID(),
          text: params.note,
          ...(Array.isArray(params.tags) ? { tags: params.tags } : {}),
          createdAt: new Date().toISOString(),
        });
      }
      if (isPlainObject(params.extra)) {
        assertSafeJsonValue(params.extra, 0, "extra");
        Object.assign(doc, structuredClone(params.extra));
      }
      doc.updatedAt = new Date().toISOString();
      writeJsonFile(file, doc, ctx.dryRun);
      return { changed: [], result: { file, ...doc } };
    },
  });

  registry.register({
    id: "project.shotlist",
    namespace: "project",
    summary: "Generate a consolidated shotlist combining shots, cam, lights, adjust, dialogue, markers, and metadata",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const fromFilter =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const toFilter =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;

      const [shotsRes, camRes, lightsRes, adjRes, markersRes, bundle] = await Promise.all([
        ctx.readOrDefault("shots"),
        ctx.readOrDefault("cam"),
        ctx.readOrDefault("lights"),
        ctx.readOrDefault("adjustment"),
        ctx.readOrDefault("markers"),
        ctx.loadTimingBundle(),
      ]);

      const shots = Array.isArray(shotsRes.data) ? shotsRes.data : [];
      const camKeys = Array.isArray(camRes.data) ? camRes.data : [];
      const lightKeys = normalizeLightsDoc(lightsRes.data).keys;
      const adjItems = adjRes.data?.items ?? [];
      const markers = readMarkersItems(markersRes.data);
      const clock = compileTiming(bundle.timing ?? {}, bundle.duration);

      const metaDoc = readJsonSafe(studioFile(ctx.projectDir, "metadata.json"), {
        project: {},
        items: {},
      });
      const shotMeta = metaDoc.items?.shots ?? {};

      const vmPath = join(ctx.projectDir, "renders/live/voice_map.json");
      const vm = existsSync(vmPath) ? readJsonSafe(vmPath, {}) : {};
      const voiceWarp = bundle.edit.voice?.warp ?? [];
      const words = (
        Array.isArray(vm.lines)
          ? vm.lines.flatMap((l) => (Array.isArray(l.words) ? l.words : []))
          : (vm.words ?? [])
      )
        .filter((w) => w && Number.isFinite(w.s) && Number.isFinite(w.e))
        .map((w) => ({
          w: w.w,
          s: warp(voiceWarp, w.s, 0, 1),
          e: warp(voiceWarp, w.e, 0, 1),
        }));

      const rows = [];
      for (let i = 0; i < shots.length; i++) {
        const sh = shots[i];
        const sceneFrom = sh.t ?? 0;
        const sceneTo = shots[i + 1]?.t ?? bundle.duration;
        if (sceneTo <= fromFilter + 1e-9 || sceneFrom >= toFilter - 1e-9) continue;

        const spanCam = camKeys.filter((k) => k.t >= sceneFrom - 1e-6 && k.t < sceneTo - 1e-6);
        const activeCam = spanCam[0] ?? camKeys.findLast((k) => k.t <= sceneFrom + 1e-6) ?? null;
        const activeLight =
          lightKeys.findLast((k) => k.t <= sceneFrom + 1e-6) ??
          lightKeys.find((k) => k.t >= sceneFrom && k.t < sceneTo) ??
          null;
        const spanAdj = adjItems
          .filter((a) => a.to > sceneFrom + 1e-6 && a.from < sceneTo - 1e-6)
          .map((a) => ({ id: a.id, name: a.name, look: a.grade?.look ?? null }));
        const spanMarkers = markers
          .filter((m) => {
            const mt = m.t ?? m.from ?? 0;
            const me = m.to ?? (m.duration ? mt + m.duration : mt);
            return me >= sceneFrom - 1e-6 && mt < sceneTo - 1e-6;
          })
          .map((m) => ({ id: m.id, name: m.name ?? "", kind: m.kind ?? "comment", t: m.t ?? m.from }));
        const spokenWords = words.filter((w) => w.e > sceneFrom + 1e-6 && w.s < sceneTo - 1e-6);

        rows.push({
          index: i,
          id: sh.id ?? null,
          name: sh.name ?? `Shot ${i + 1}`,
          sceneFrom: round6(sceneFrom),
          sceneTo: round6(sceneTo),
          duration: round6(Math.max(0, sceneTo - sceneFrom)),
          heardFrom: round6(clock.outputAt(sceneFrom, "after")),
          heardTo: round6(clock.outputAt(sceneTo, "before")),
          camera: {
            rig: sh.camera?.look ?? null,
            mm: activeCam?.mm ?? null,
            fov: activeCam?.fov ?? null,
            keysInShot: spanCam.length,
          },
          lighting: activeLight ? { preset: activeLight.preset ?? null, keyId: activeLight.id ?? null } : null,
          adjust: {
            shotLook: sh.adjust?.look ?? null,
            layers: spanAdj,
          },
          dialogue: spokenWords.map((w) => w.w).join(" "),
          markers: spanMarkers,
          metadata:
            (sh.id && Object.hasOwn(shotMeta, sh.id) ? shotMeta[sh.id] : undefined) ??
            (Object.hasOwn(shotMeta, String(i)) ? shotMeta[String(i)] : undefined) ??
            sh.meta ??
            null,
        });
      }

      return {
        result: {
          count: rows.length,
          projectMetadata: metaDoc.project ?? {},
          shots: rows,
        },
      };
    },
  });

  registry.register({
    id: "project.exportBundle",
    namespace: "project",
    summary: "Extract a rebased [from, to] timeline span + transitive media/keyFiles/LUT closure into a standalone mini-film folder",
    effect: "write",
    params: {
      outDir: { type: "string", required: true },
      from: { type: "time", default: 0 },
      to: { type: "time" },
      overwrite: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const targetDir = assertInsideDir(ctx.projectDir, params.outDir, "Bundle output directory");
      if (resolve(targetDir) === resolve(ctx.projectDir)) {
        throw new UsageError("outDir cannot be the project root itself");
      }
      if (existsSync(targetDir) && !params.overwrite) {
        const entries = readdirSync(targetDir);
        if (entries.length) {
          throw new OpError(
            `Bundle directory "${params.outDir}" is not empty (pass overwrite=true)`,
            "ALREADY_EXISTS",
          );
        }
      }

      const bundle = await ctx.loadTimingBundle();
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : bundle.duration,
      );
      if (to <= from) throw new UsageError("project.exportBundle requires to > from");
      const spanDur = round6(to - from);

      const conf = readPackageConfig(ctx.projectDir);
      const pkg = existsSync(join(ctx.projectDir, "package.json"))
        ? readJsonSafe(join(ctx.projectDir, "package.json"), {})
        : {};

      const [shotsRes, camRes, lightsRes, textRes, adjRes, openRes, markersRes, soundRes, timingRes] =
        await Promise.all([
          ctx.read("shots").catch(() => null),
          ctx.read("cam").catch(() => null),
          ctx.read("lights").catch(() => null),
          ctx.read("text").catch(() => null),
          ctx.read("adjustment").catch(() => null),
          ctx.read("openfilm").catch(() => null),
          ctx.read("markers").catch(() => null),
          ctx.read("sound").catch(() => null),
          ctx.read("timing").catch(() => null),
        ]);

      const filesToWrite = [];
      const filesToCopy = [];

      const queueJson = (rel, data) => {
        const dest = assertInsideDir(targetDir, rel, "Bundle file");
        filesToWrite.push({ rel: rel.replaceAll("\\", "/"), dest, content: JSON.stringify(data, null, 2) + "\n" });
      };
      const queueCopy = (srcRel, destRel = srcRel) => {
        const srcAbs = assertInsideDir(ctx.projectDir, srcRel, "Source asset");
        const destAbs = assertInsideDir(targetDir, destRel, "Bundle asset");
        if (existsSync(srcAbs) && !filesToCopy.some((c) => c.dest === destAbs)) {
          filesToCopy.push({ rel: destRel.replaceAll("\\", "/"), src: srcAbs, dest: destAbs });
        }
      };

      const usedLuts = new Set();
      const collectLut = (grade) => {
        const url = grade?.lut?.url;
        if (typeof url === "string" && url.startsWith("/studio-luts/")) {
          usedLuts.add(url.slice(1));
        }
      };

      if (shotsRes?.exists && Array.isArray(shotsRes.data)) {
        const rebasedShots = rebaseTimedTree(shotsRes.data, from, to);
        for (const s of rebasedShots) collectLut(s.adjust);
        queueJson(conf.shotsTimeline ?? "src/timeline/shots.json", rebasedShots);
      }
      if (camRes?.exists && Array.isArray(camRes.data)) {
        queueJson(conf.camTimeline ?? "src/timeline/cam.json", rebaseTimedTree(camRes.data, from, to));
      }
      if (lightsRes?.exists) {
        const norm = normalizeLightsDoc(lightsRes.data);
        const rebasedKeys = rebaseTimedTree(norm.keys, from, to);
        const nextLights = Array.isArray(lightsRes.data) ? rebasedKeys : { ...lightsRes.data, keys: rebasedKeys };
        queueJson(conf.lightsTimeline ?? "src/timeline/lights.json", nextLights);
      }
      if (textRes?.exists) {
        queueJson(conf.textTimeline ?? "src/timeline/text.json", {
          ...textRes.data,
          items: rebaseSpanItems(textRes.data?.items, from, to),
        });
      }
      if (adjRes?.exists) {
        const items = rebaseSpanItems(adjRes.data?.items, from, to);
        for (const it of items) collectLut(it.grade);
        queueJson(conf.adjustmentTimeline ?? "src/timeline/adjust.json", { ...adjRes.data, items });
      }
      if (openRes?.exists) {
        const items = rebaseSpanItems(openRes.data?.items, from, to);
        for (const it of items) {
          if (typeof it.asset === "string" && it.asset.startsWith("/")) {
            const relAsset = it.asset.slice(1);
            if (existsSync(join(ctx.projectDir, "assets/public", relAsset))) {
              queueCopy(join("assets/public", relAsset));
            } else if (existsSync(join(ctx.projectDir, "public", relAsset))) {
              queueCopy(join("public", relAsset));
            }
          }
        }
        queueJson(conf.openfilmTimeline ?? "src/timeline/openfilm.json", { ...openRes.data, items });
      }
      if (markersRes?.exists) {
        const raw = readMarkersItems(markersRes.data);
        const rebasedMarkers = raw
          .filter((m) => {
            const t = m.t ?? m.from ?? 0;
            const e = m.to ?? (m.duration ? t + m.duration : t);
            return e >= from - 1e-6 && t <= to + 1e-6;
          })
          .map((m) => {
            const copy = structuredClone(m);
            const t = m.t ?? m.from ?? 0;
            const clampedT = round6(Math.max(0, t - from));
            if (copy.t !== undefined) copy.t = clampedT;
            else copy.from = clampedT;
            return copy;
          });
        queueJson(
          conf.markersTimeline ?? "src/timeline/markers.json",
          Array.isArray(markersRes.data) ? rebasedMarkers : { ...markersRes.data, items: rebasedMarkers },
        );
      }

      if (soundRes?.exists) {
        const beds = rebaseSpanItems(soundRes.data?.beds, from, to).map((b) => {
          if (Array.isArray(b.gainKeys)) {
            b.gainKeys = b.gainKeys
              .map((gk) => ({ ...gk, t: round6(gk.t - from) }))
              .filter((gk) => gk.t >= 0 && gk.t <= spanDur);
          }
          return b;
        });
        const sfx = (soundRes.data?.sfx ?? [])
          .filter((s) => s.at >= from - 1e-6 && s.at < to - 1e-6)
          .map((s) => ({ ...structuredClone(s), at: round6(s.at - from) }));
        queueJson(conf.soundTimeline ?? "src/timeline/audio.json", { ...soundRes.data, beds, sfx });

        let soundSvc = null;
        try {
          soundSvc = openSound(ctx.projectDir, conf);
        } catch {}
        const sfxDir = conf.sfx ?? "sound/sfx";
        const usedNames = new Set([
          ...beds.map((b) => b.name),
          ...sfx.map((s) => s.name),
        ]);
        for (const name of usedNames) {
          const srcFile = soundSvc ? soundSvc.fileOf(name) : null;
          if (!srcFile || !existsSync(srcFile)) continue;
          const relInsideProject = relative(ctx.projectDir, srcFile);
          if (!relInsideProject.startsWith("..")) {
            queueCopy(relInsideProject);
          } else {
            const destRel = join(sfxDir, basename(srcFile));
            const destAbs = assertInsideDir(targetDir, destRel, "Bundle sound asset");
            filesToCopy.push({ rel: destRel.replaceAll("\\", "/"), src: srcFile, dest: destAbs });
          }
        }
        if (soundRes.data?.voice) {
          const narName = soundRes.data.narration ?? "narration";
          const narRel = conf.soundSources?.[narName] ?? "assets/public/agent/full_voice.wav";
          if (existsSync(join(ctx.projectDir, narRel))) queueCopy(narRel);
        }
      }

      if (timingRes?.exists) {
        const td = timingRes.data ?? {};
        queueJson(conf.timingTimeline ?? "src/timeline/timing.json", {
          ...td,
          ...(Array.isArray(td.speeds) ? { speeds: rebaseSpanItems(td.speeds, from, to) } : {}),
          ...(Array.isArray(td.cuts) ? { cuts: rebaseSpanItems(td.cuts, from, to) } : {}),
          ...(Array.isArray(td.gaps) ? { gaps: rebaseSpanItems(td.gaps, from, to) } : {}),
          ...(Array.isArray(td.velocity) ? { velocity: rebaseSpanItems(td.velocity, from, to) } : {}),
          ...(Array.isArray(td.freezes)
            ? {
                freezes: td.freezes
                  .filter((f) => f.at >= from - 1e-6 && f.at <= to + 1e-6)
                  .map((f) => ({ ...structuredClone(f), at: round6(f.at - from) })),
              }
            : {}),
        });
      }

      for (const [idx, rel] of Object.keys(conf.keyFiles ?? {}).entries()) {
        const kRes = await ctx.read(`keys/${idx}`).catch(() => null);
        if (kRes?.exists) {
          queueJson(rel, rebaseTimedTree(kRes.data, from, to));
        }
      }

      for (const lutRel of usedLuts) {
        if (existsSync(join(ctx.projectDir, "assets/public", lutRel))) {
          queueCopy(join("assets/public", lutRel));
        } else if (existsSync(join(ctx.projectDir, "public", lutRel))) {
          queueCopy(join("public", lutRel));
        }
      }

      const editCopy = structuredClone(bundle.edit ?? {});
      editCopy.end = spanDur;
      queueJson("src/edit.json", editCopy);
      queueJson("package.json", {
        ...pkg,
        name: `${pkg.name ?? basename(ctx.projectDir)}-bundle`,
      });
      if (existsSync(join(ctx.projectDir, "src/scene.ts"))) {
        queueCopy("src/scene.ts");
      }

      if (!ctx.dryRun) {
        mkdirSync(targetDir, { recursive: true });
        for (const w of filesToWrite) {
          mkdirSync(dirname(w.dest), { recursive: true });
          atomicWriteSync(w.dest, w.content);
        }
        for (const c of filesToCopy) {
          mkdirSync(dirname(c.dest), { recursive: true });
          copyFileSync(c.src, c.dest);
        }
      }

      return {
        changed: [],
        result: {
          outDir: targetDir,
          from,
          to,
          duration: spanDur,
          writtenFiles: filesToWrite.map((f) => f.rel),
          copiedAssets: filesToCopy.map((f) => f.rel),
        },
      };
    },
  });

  registry.register({
    id: "project.template.list",
    namespace: "project",
    summary: "List reusable film skeleton templates in .studio/templates/",
    effect: "read",
    params: {
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const tDir = params.dir
        ? assertInsideDir(ctx.projectDir, params.dir, "Templates directory")
        : studioFile(ctx.projectDir, "templates");
      if (!existsSync(tDir)) return { result: { count: 0, templates: [], dir: tDir } };
      const templates = [];
      for (const f of readdirSync(tDir)) {
        if (!f.endsWith(".json")) continue;
        try {
          const parsed = readJsonSafe(join(tDir, f), null);
          if (!parsed) continue;
          templates.push({
            name: parsed.name ?? f.slice(0, -5),
            description: parsed.description ?? "",
            ratio: parsed.ratio ?? "16:9",
            docs: Object.keys(parsed.docs ?? {}),
            createdAt: parsed.createdAt ?? null,
            file: join(tDir, f),
          });
        } catch {}
      }
      return { result: { count: templates.length, templates, dir: tDir } };
    },
  });

  registry.register({
    id: "project.template.save",
    namespace: "project",
    summary: "Save the current film timelines, ratio, and palette as a reusable template in .studio/templates/",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      description: { type: "string", default: "" },
      include: { type: "array" },
      includePalette: { type: "boolean", default: true },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "template name");
      const tDir = params.dir
        ? assertInsideDir(ctx.projectDir, params.dir, "Templates directory")
        : studioFile(ctx.projectDir, "templates");
      const docsToSave = Array.isArray(params.include) ? params.include : TEMPLATE_DOCS;
      const docs = {};
      for (const docName of docsToSave) {
        assertSafeKey(docName, "template doc name");
        const canonical = assertSafeKey(resolveDocName(docName, ctx.projectDir), "template doc name");
        const got = await ctx.read(canonical).catch(() => null);
        if (got?.exists) docs[canonical] = structuredClone(got.data);
      }
      const conf = readPackageConfig(ctx.projectDir);
      const palette = params.includePalette
        ? readJsonSafe(studioFile(ctx.projectDir, "palette.json"), null)
        : null;
      const tpl = {
        schema: "live-studio-template/v1",
        name,
        description: params.description,
        ratio: conf.ratio ?? "16:9",
        createdAt: new Date().toISOString(),
        docs,
        ...(palette ? { palette } : {}),
      };
      const file = join(tDir, `${name}.json`);
      writeJsonFile(file, tpl, ctx.dryRun);
      return {
        changed: [],
        result: { name, file, docs: Object.keys(docs), ratio: tpl.ratio },
      };
    },
  });

  registry.register({
    id: "project.template.apply",
    namespace: "project",
    summary: "Apply a saved film template from .studio/templates/ into the current film",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      docs: { type: "array" },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "template name");
      const tDir = params.dir
        ? assertInsideDir(ctx.projectDir, params.dir, "Templates directory")
        : studioFile(ctx.projectDir, "templates");
      const file = join(tDir, `${name}.json`);
      if (!existsSync(file)) throw new OpError(`Template "${name}" not found`, "NOT_FOUND");
      const tpl = readJsonSafe(file, {});
      if (!isPlainObject(tpl.docs)) {
        throw new OpError(`Invalid template "${name}": missing docs`, "SCHEMA_ERROR");
      }
      const wanted = Array.isArray(params.docs) ? new Set(params.docs) : null;
      const changed = [];
      for (const [docName, data] of Object.entries(tpl.docs)) {
        assertSafeKey(docName, "template doc name");
        if (wanted && !wanted.has(docName)) continue;
        assertSafeJsonValue(data, 0, `template doc "${docName}"`);
        const got = await ctx.readOrDefault(docName);
        await ctx.write(docName, got.version, structuredClone(data));
        changed.push(docName);
      }
      if (tpl.palette && !ctx.dryRun) {
        writeJsonFile(studioFile(ctx.projectDir, "palette.json"), tpl.palette, ctx.dryRun);
      }
      return { changed, result: { name, appliedDocs: changed } };
    },
  });

  registry.register({
    id: "metadata.get",
    namespace: "metadata",
    summary: "Read project-level or per-item structured metadata from .studio/metadata.json",
    effect: "read",
    params: {
      lane: { type: "string" },
      id: { type: "string" },
      index: { type: "number" },
      key: { type: "string" },
    },
    async run(params, ctx) {
      const key = params.key !== undefined ? assertSafeKey(params.key, "metadata key") : undefined;
      const file = studioFile(ctx.projectDir, "metadata.json");
      const store = readJsonSafe(file, { project: {}, items: {} });
      if (!params.lane) {
        const data = store.project ?? {};
        return {
          result: {
            scope: "project",
            data: key ? (Object.hasOwn(data, key) ? data[key] : null) : data,
          },
        };
      }
      const canonical = assertSafeKey(resolveDocName(params.lane, ctx.projectDir), "lane");
      const laneStore =
        store.items && Object.hasOwn(store.items, canonical) ? store.items[canonical] : {};
      if (params.id === undefined && params.index === undefined) {
        return { result: { scope: "lane", lane: canonical, items: laneStore } };
      }
      const refKey = assertSafeKey(params.id ?? String(params.index), "item ref");
      const data = Object.hasOwn(laneStore, refKey) ? laneStore[refKey] : {};
      return {
        result: {
          scope: "item",
          lane: canonical,
          ref: refKey,
          data: key ? (Object.hasOwn(data, key) ? data[key] : null) : data,
        },
      };
    },
  });

  registry.register({
    id: "metadata.set",
    namespace: "metadata",
    summary: "Set structured production tags (scene, shot, take, mood, qcStatus, label) on project or item",
    effect: "write",
    params: {
      lane: { type: "string" },
      id: { type: "string" },
      index: { type: "number" },
      scene: { type: "string" },
      shot: { type: "string" },
      take: { type: "string" },
      mood: { type: "string" },
      qcStatus: { type: "string" },
      label: { type: "string" },
      data: { type: "object" },
      clear: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const file = studioFile(ctx.projectDir, "metadata.json");
      const store = readJsonSafe(file, { project: {}, items: {} });
      store.project ??= {};
      store.items ??= {};

      const patch = {};
      for (const k of ["scene", "shot", "take", "mood", "qcStatus", "label"]) {
        if (params[k] !== undefined) patch[k] = params[k];
      }
      if (isPlainObject(params.data)) {
        assertSafeJsonValue(params.data, 0, "metadata data");
        Object.assign(patch, structuredClone(params.data));
      }

      if (!params.lane) {
        store.project = params.clear ? patch : { ...store.project, ...patch };
        writeJsonFile(file, store, ctx.dryRun);
        return { changed: [], result: { scope: "project", file, data: store.project } };
      }

      if (params.id === undefined && params.index === undefined) {
        throw new UsageError("Specify id or index when setting lane item metadata");
      }
      const canonical = assertSafeKey(resolveDocName(params.lane, ctx.projectDir), "lane");
      const refKey = assertSafeKey(params.id ?? String(params.index), "item ref");
      if (!Object.hasOwn(store.items, canonical)) store.items[canonical] = {};
      const prev = Object.hasOwn(store.items[canonical], refKey)
        ? store.items[canonical][refKey]
        : {};
      const next = params.clear ? patch : { ...prev, ...patch };
      if (!Object.keys(next).length) delete store.items[canonical][refKey];
      else store.items[canonical][refKey] = next;

      writeJsonFile(file, store, ctx.dryRun);
      return {
        changed: [],
        result: { scope: "item", lane: canonical, ref: refKey, file, data: next },
      };
    },
  });

  registry.register({
    id: "colors.list",
    namespace: "colors",
    summary: "List named color swatches in .studio/palette.json (max 64)",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const file = studioFile(ctx.projectDir, "palette.json");
      const pal = readJsonSafe(file, { swatches: [] });
      const swatches = Array.isArray(pal.swatches) ? pal.swatches : [];
      return { result: { count: swatches.length, max: MAX_PALETTE_SWATCHES, swatches, file } };
    },
  });

  registry.register({
    id: "colors.set",
    namespace: "colors",
    summary: "Add or update a named #RRGGBB swatch in .studio/palette.json (max 64)",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      hex: { type: "string", required: true },
      note: { type: "string" },
    },
    async run(params, ctx) {
      const name = String(params.name ?? "").trim();
      if (!name || name.length > 64) {
        throw new UsageError("Swatch name must be 1..64 characters");
      }
      const hex = normalizeHex(params.hex);
      const file = studioFile(ctx.projectDir, "palette.json");
      const pal = readJsonSafe(file, { swatches: [] });
      const swatches = Array.isArray(pal.swatches) ? pal.swatches : [];
      const idx = swatches.findIndex((s) => s.name?.toLowerCase() === name.toLowerCase());
      const entry = {
        name,
        hex,
        ...(params.note !== undefined ? { note: params.note } : {}),
      };
      if (idx >= 0) {
        swatches[idx] = entry;
      } else {
        if (swatches.length >= MAX_PALETTE_SWATCHES) {
          throw new OpError(
            `Palette limit reached (max ${MAX_PALETTE_SWATCHES} swatches)`,
            "LIMIT_EXCEEDED",
          );
        }
        swatches.push(entry);
      }
      writeJsonFile(file, { swatches }, ctx.dryRun);
      return {
        changed: [],
        result: { swatch: entry, count: swatches.length, file },
      };
    },
  });

  registry.register({
    id: "colors.remove",
    namespace: "colors",
    summary: "Remove a named color swatch from .studio/palette.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
    },
    async run(params, ctx) {
      const name = String(params.name ?? "").trim();
      const file = studioFile(ctx.projectDir, "palette.json");
      const pal = readJsonSafe(file, { swatches: [] });
      const swatches = Array.isArray(pal.swatches) ? pal.swatches : [];
      const next = swatches.filter((s) => s.name?.toLowerCase() !== name.toLowerCase());
      if (next.length === swatches.length) {
        throw new OpError(`Color swatch "${name}" not found`, "NOT_FOUND");
      }
      writeJsonFile(file, { swatches: next }, ctx.dryRun);
      return { changed: [], result: { removed: name, count: next.length, file } };
    },
  });

  registry.register({
    id: "presets.export",
    namespace: "presets",
    summary: "Export a saved preset into a portable cross-project preset bundle JSON file",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      kind: { type: "string", enum: [...PRESET_KINDS], required: true },
      out: { type: "string", required: true },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "preset name");
      const srcFile = join(presetDirOf(ctx.projectDir, params.dir, params.kind), `${name}.json`);
      if (!existsSync(srcFile)) {
        throw new OpError(`Preset "${params.kind}/${name}" not found`, "NOT_FOUND");
      }
      const preset = readJsonSafe(srcFile, {});
      const outFile = assertInsideDir(ctx.projectDir, params.out, "Export file path");
      const conf = readPackageConfig(ctx.projectDir);
      const bundle = {
        schema: "live-studio-preset-bundle/v1",
        exportedAt: new Date().toISOString(),
        sourceRatio: conf.ratio ?? "16:9",
        preset,
      };
      writeJsonFile(outFile, bundle, ctx.dryRun);
      return { changed: [], result: { kind: params.kind, name, file: outFile } };
    },
  });

  registry.register({
    id: "presets.import",
    namespace: "presets",
    summary: "Import a cross-project preset bundle with schema/key validation and optional spatial scaling",
    effect: "write",
    params: {
      file: { type: "string", required: true },
      name: { type: "string" },
      kind: { type: "string", enum: [...PRESET_KINDS] },
      dir: { type: "string" },
      overwrite: { type: "boolean", default: false },
      scaleSpatial: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const inFile = assertInsideDir(ctx.projectDir, params.file, "Import preset file");
      if (!existsSync(inFile)) {
        throw new OpError(`Preset file not found: "${params.file}"`, "NOT_FOUND");
      }
      const raw = readJsonSafe(inFile, {});
      const presetObj = isPlainObject(raw.preset) ? raw.preset : raw;
      if (!isPlainObject(presetObj) || presetObj.data === undefined) {
        throw new OpError("Invalid preset bundle: missing preset.data", "SCHEMA_ERROR");
      }
      const kind = params.kind ?? presetObj.kind;
      if (!PRESET_KINDS.has(kind)) {
        throw new UsageError(`Invalid preset kind "${kind}"`);
      }
      const name = sanitizeSlug(params.name ?? presetObj.name, "preset name");
      const destFile = join(presetDirOf(ctx.projectDir, params.dir, kind), `${name}.json`);
      if (existsSync(destFile) && !params.overwrite) {
        throw new OpError(
          `Preset "${kind}/${name}" already exists (pass overwrite=true)`,
          "ALREADY_EXISTS",
        );
      }

      const conf = readPackageConfig(ctx.projectDir);
      const targetRatio = conf.ratio ?? "16:9";
      const data =
        params.scaleSpatial && kind === "text"
          ? scaleTextPresetSpatial(presetObj.data, raw.sourceRatio, targetRatio)
          : structuredClone(presetObj.data);

      const saved = {
        name,
        kind,
        spanDuration: typeof presetObj.spanDuration === "number" ? presetObj.spanDuration : 0,
        createdAt: presetObj.createdAt ?? new Date().toISOString(),
        importedAt: new Date().toISOString(),
        data,
      };
      writeJsonFile(destFile, saved, ctx.dryRun);
      return {
        changed: [],
        result: { kind, name, file: destFile, scaled: Boolean(params.scaleSpatial && kind === "text") },
      };
    },
  });

  registry.register({
    id: "presets.rename",
    namespace: "presets",
    summary: "Rename a saved preset in .studio/presets/",
    effect: "write",
    params: {
      kind: { type: "string", enum: [...PRESET_KINDS], required: true },
      from: { type: "string", required: true },
      to: { type: "string", required: true },
      dir: { type: "string" },
      overwrite: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const oldName = sanitizeSlug(params.from, "source preset name");
      const newName = sanitizeSlug(params.to, "target preset name");
      const dir = presetDirOf(ctx.projectDir, params.dir, params.kind);
      const srcFile = join(dir, `${oldName}.json`);
      const dstFile = join(dir, `${newName}.json`);
      if (!existsSync(srcFile)) {
        throw new OpError(`Preset "${params.kind}/${oldName}" not found`, "NOT_FOUND");
      }
      if (existsSync(dstFile) && !params.overwrite && oldName !== newName) {
        throw new OpError(`Target preset "${params.kind}/${newName}" already exists`, "ALREADY_EXISTS");
      }
      const preset = readJsonSafe(srcFile, {});
      preset.name = newName;
      if (!ctx.dryRun) {
        atomicWriteSync(dstFile, JSON.stringify(preset, null, 2) + "\n");
        if (srcFile !== dstFile) rmSync(srcFile, { force: true });
      }
      return { changed: [], result: { kind: params.kind, from: oldName, to: newName, file: dstFile } };
    },
  });

  registry.register({
    id: "export.resolve",
    namespace: "export",
    summary: "Fast zero-Chrome render preflight computing resolution, fps, frame counts, chunks, and warnings",
    effect: "read",
    params: {
      preset: { type: "string" },
      target: { type: "string", enum: ["draft", "clip", "final", "poster", "stills", "captions"] },
      res: { type: "number" },
      fps: { type: "number" },
      chunkSec: { type: "number" },
      samples: { type: "number" },
      ratio: { type: "string", enum: [...RATIOS] },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "heard" },
    },
    async run(params, ctx) {
      const conf = readPackageConfig(ctx.projectDir);
      const store = readExportPresetsStore(ctx.projectDir);
      let presetObj = null;
      if (params.preset) {
        const clean = sanitizeSlug(params.preset, "export preset name");
        presetObj =
          (store.presets && Object.hasOwn(store.presets, clean) ? store.presets[clean] : null) ??
          (Object.hasOwn(BUILTIN_EXPORT_PRESETS, clean) ? BUILTIN_EXPORT_PRESETS[clean] : null);
        if (!presetObj) {
          throw new OpError(`Export preset "${clean}" not found`, "NOT_FOUND");
        }
      }

      const target = params.target ?? presetObj?.target ?? "draft";
      const ratio = params.ratio ?? presetObj?.ratio ?? ratioOf({ "live-studio": conf });
      const defaultRes = target === "final" || target === "poster" ? (ratio === "9:16" ? 1080 : 1440) : 720;
      const res = params.res ?? presetObj?.res ?? defaultRes;
      const fps = params.fps ?? presetObj?.fps ?? 30;
      const chunkSec = params.chunkSec ?? presetObj?.chunkSec ?? 30;
      const samples = params.samples ?? presetObj?.samples ?? (target === "final" || target === "poster" ? 8 : 1);

      if (!Number.isFinite(res) || res <= 0) throw new UsageError("res must be > 0");
      if (!Number.isFinite(fps) || fps <= 0) throw new UsageError("fps must be > 0");
      if (!Number.isFinite(chunkSec) || chunkSec <= 0) throw new UsageError("chunkSec must be > 0");
      if (!Number.isInteger(samples) || samples < 1) {
        throw new UsageError("samples must be an integer >= 1");
      }

      const longEdge = Math.round((res * 16) / 9);
      const [width, height] = sizeOf(ratio, longEdge);

      const bundle = await ctx.loadTimingBundle();
      const clock = compileTiming(bundle.timing ?? {}, bundle.duration);
      const sceneDuration = round6(bundle.duration);
      const heardDuration = round6(clock.duration);
      const totalFrames = frameCountOf(heardDuration, fps);

      const rangeFrom =
        params.from !== undefined ? resolveTime(params.from, params.clock, bundle) : 0;
      const rangeTo =
        params.to !== undefined ? resolveTime(params.to, params.clock, bundle) : heardDuration;
      const warnings = [];
      if (rangeTo <= rangeFrom) {
        warnings.push(`Export range [${rangeFrom}, ${rangeTo}] is empty or inverted`);
      }
      if (width % 2 !== 0 || height % 2 !== 0) {
        warnings.push(`Odd pixel dimensions ${width}x${height} may fail H.264 yuv420p encoding`);
      }
      if (typeof bundle.edit?.end !== "number") {
        warnings.push("src/edit.json is missing numeric end duration");
      }

      const span =
        rangeTo > rangeFrom
          ? spanOf([Math.max(0, rangeFrom), Math.min(heardDuration, rangeTo)], fps, totalFrames - 1)
          : { first: 0, last: 0, file: "" };
      const chunks =
        rangeTo > rangeFrom
          ? chunksOf(Math.max(0.01, rangeTo - rangeFrom), chunkSec, fps).map(([first, last], index) => ({
              index,
              firstFrame: span.first + first,
              lastFrame: span.first + last,
            }))
          : [];

      const offlineMedia = [];
      const soundRes = await ctx.read("sound").catch(() => null);
      if (soundRes?.exists) {
        const sfxDir = join(ctx.projectDir, conf.sfx ?? "sound/sfx");
        let soundSvc;
        const getSoundSvc = () => {
          if (soundSvc !== undefined) return soundSvc;
          try {
            soundSvc = openSound(ctx.projectDir, conf);
          } catch {
            soundSvc = null;
          }
          return soundSvc;
        };
        const hasLocalClip = (name) =>
          existsSync(join(sfxDir, `${name}.wav`)) ||
          existsSync(join(sfxDir, `${name}.ogg`)) ||
          existsSync(join(sfxDir, name));
        if (soundRes.data?.voice) {
          const narName = soundRes.data.narration ?? "narration";
          const narRel = conf.soundSources?.[narName] ?? "assets/public/agent/full_voice.wav";
          if (!existsSync(join(ctx.projectDir, narRel))) {
            offlineMedia.push({ kind: "voice", name: narName, path: narRel });
          }
        }
        for (const listName of ["beds", "sfx"]) {
          for (const clip of soundRes.data?.[listName] ?? []) {
            if (!clip?.name) continue;
            if (hasLocalClip(clip.name)) continue;
            const svc = getSoundSvc();
            if (!svc || !svc.fileOf(clip.name)) {
              offlineMedia.push({ kind: listName, name: clip.name });
            }
          }
        }
      }
      if (offlineMedia.length) {
        warnings.push(`${offlineMedia.length} offline/missing audio asset(s) detected`);
      }

      return {
        result: {
          target,
          preset: presetObj ? presetObj.name : null,
          width,
          height,
          fps,
          ratio,
          samples,
          sceneDuration,
          heardDuration,
          totalFrames,
          range: {
            from: round6(rangeFrom),
            to: round6(rangeTo),
            duration: round6(Math.max(0, rangeTo - rangeFrom)),
            firstFrame: span.first,
            lastFrame: span.last,
            frames: rangeTo > rangeFrom ? span.last - span.first + 1 : 0,
          },
          chunkCount: chunks.length,
          chunks,
          offlineMedia,
          warnings,
        },
      };
    },
  });

  registry.register({
    id: "export.presets.list",
    namespace: "export",
    summary: "List built-in and custom export render profiles (.studio/export-presets.json)",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const store = readExportPresetsStore(ctx.projectDir);
      const custom = Object.values(store.presets ?? {}).map((p) => ({ ...p, builtin: false }));
      const builtins = Object.values(BUILTIN_EXPORT_PRESETS);
      const presets = [...custom, ...builtins];
      return { result: { count: presets.length, custom, builtins, presets } };
    },
  });

  registry.register({
    id: "export.presets.get",
    namespace: "export",
    summary: "Get a built-in or custom export render profile by name",
    effect: "read",
    params: {
      name: { type: "string", required: true },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "export preset name");
      const store = readExportPresetsStore(ctx.projectDir);
      const custom =
        store.presets && Object.hasOwn(store.presets, name) ? store.presets[name] : null;
      if (custom) return { result: { ...custom, builtin: false } };
      const builtin = Object.hasOwn(BUILTIN_EXPORT_PRESETS, name)
        ? BUILTIN_EXPORT_PRESETS[name]
        : null;
      if (builtin) return { result: builtin };
      throw new OpError(`Export preset "${name}" not found`, "NOT_FOUND");
    },
  });

  registry.register({
    id: "export.presets.save",
    namespace: "export",
    summary: "Save a custom export render profile in .studio/export-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      target: { type: "string", enum: ["draft", "clip", "final", "poster", "stills", "captions"], default: "final" },
      res: { type: "number", default: 1080 },
      fps: { type: "number", default: 30 },
      ratio: { type: "string", enum: [...RATIOS] },
      samples: { type: "number", default: 8 },
      chunkSec: { type: "number", default: 30 },
      crf: { type: "number" },
      bitrate: { type: "string" },
      description: { type: "string", default: "" },
      extra: { type: "object" },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "export preset name");
      if (Object.hasOwn(BUILTIN_EXPORT_PRESETS, name)) {
        throw new OpError(`Cannot overwrite built-in export preset "${name}"`, "FORBIDDEN");
      }
      if (!Number.isFinite(params.res) || params.res <= 0) {
        throw new UsageError("res must be > 0");
      }
      if (!Number.isFinite(params.fps) || params.fps <= 0) {
        throw new UsageError("fps must be > 0");
      }
      if (!Number.isFinite(params.chunkSec) || params.chunkSec <= 0) {
        throw new UsageError("chunkSec must be > 0");
      }
      if (!Number.isInteger(params.samples) || params.samples < 1) {
        throw new UsageError("samples must be an integer >= 1");
      }
      if (
        params.crf !== undefined &&
        (!Number.isFinite(params.crf) || params.crf < 0 || params.crf > 51)
      ) {
        throw new UsageError("crf must be finite in 0..51");
      }
      if (isPlainObject(params.extra)) {
        assertSafeJsonValue(params.extra, 0, "extra");
      }
      const entry = {
        name,
        target: params.target,
        res: params.res,
        fps: params.fps,
        ...(params.ratio ? { ratio: params.ratio } : {}),
        samples: params.samples,
        chunkSec: params.chunkSec,
        ...(params.crf !== undefined ? { crf: params.crf } : {}),
        ...(params.bitrate !== undefined ? { bitrate: params.bitrate } : {}),
        description: params.description,
        ...(isPlainObject(params.extra) ? structuredClone(params.extra) : {}),
        updatedAt: new Date().toISOString(),
      };
      const store = readExportPresetsStore(ctx.projectDir);
      store.presets ??= {};
      store.presets[name] = entry;
      writeExportPresetsStore(ctx.projectDir, store, ctx.dryRun);
      return {
        changed: [],
        result: { name, file: studioFile(ctx.projectDir, "export-presets.json"), preset: entry },
      };
    },
  });

  registry.register({
    id: "export.presets.delete",
    namespace: "export",
    summary: "Delete a custom export render profile from .studio/export-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
    },
    async run(params, ctx) {
      const name = sanitizeSlug(params.name, "export preset name");
      if (Object.hasOwn(BUILTIN_EXPORT_PRESETS, name)) {
        throw new OpError(`Cannot delete built-in export preset "${name}"`, "FORBIDDEN");
      }
      const store = readExportPresetsStore(ctx.projectDir);
      if (!store.presets || !Object.hasOwn(store.presets, name)) {
        throw new OpError(`Custom export preset "${name}" not found`, "NOT_FOUND");
      }
      delete store.presets[name];
      writeExportPresetsStore(ctx.projectDir, store, ctx.dryRun);
      return { changed: [], result: { deleted: true, name } };
    },
  });
};
