import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { computeUpstageRig, createMotivatedPractical, exposureToStops, KELVIN_PAIRS, stopsToExposure, sunStateAt } from "film-stage/lighting-craft";
import { GOBO_PRESET_IDS, LIGHT_PRESET_IDS, LIGHT_PRESETS, lightsAt, normalizeLightsDoc } from "film-stage/lights-meta";
import { LOOK_IDS, LOOKS } from "film-stage/looks";
import {
  DEFAULT_TEXT_PRESET,
  PRESET_LOCKED_STYLE_KEYS,
  resolveTextItem,
  stripSubtitlePunctuation,
} from "film-stage/titles-catalog";

import { srt } from "../captions.mjs";
import { keyRows, rowAt } from "../contract-keys.ts";
import { isPlainObject, OpError, stripBom, UsageError } from "./args.mjs";
import { sampleCamPoseHelper } from "./cam-shots.mjs";
import { resolveDocName } from "./registry.mjs";
import { atomicWriteSync } from "../safe-fs.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { warp } from "../warp.mjs";

const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;

const deepMerge = (base, patch) => {
  if (!isPlainObject(base) || !isPlainObject(patch)) return structuredClone(patch);
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
};

export const TEXT_STYLE_KEYS = [
  "kind",
  "preset",
  "x",
  "y",
  "at",
  "font",
  "weight",
  "bold",
  "italic",
  "upper",
  "size",
  "line",
  "spacing",
  "align",
  "color",
  "opacity",
  "scale",
  "rotate",
  "stroke",
  "background",
  "shadow",
  "safeArea",
  "seamlessGap",
  "stripPunctuation",
  "in",
  "out",
  "read",
];

const textStyleParams = {
  kind: { type: "string" },
  preset: { type: ["string", "null"] },
  x: { type: "number" },
  y: { type: "number" },
  at: { type: "array" },
  font: { type: "string" },
  weight: { type: "number" },
  bold: { type: "boolean" },
  italic: { type: "boolean" },
  upper: { type: "boolean" },
  size: { type: "number" },
  line: { type: "number" },
  spacing: { type: "number" },
  align: { type: "string", enum: ["left", "center", "right"] },
  color: { type: "string" },
  opacity: { type: "number" },
  scale: { type: "number" },
  rotate: { type: "number" },
  stroke: { type: ["object", "null"] },
  background: { type: ["object", "null"] },
  shadow: { type: ["boolean", "object"] },
  safeArea: { type: ["boolean", "object"] },
  seamlessGap: { type: "number" },
  stripPunctuation: { type: "boolean" },
  in: { type: "object" },
  out: { type: "object" },
  read: { type: "boolean" },
};

const findItemIndex = (items, { id, index, at }, { tField = "from", endField = "to" } = {}) => {
  if (id !== undefined) {
    const idx = items.findIndex((it) => it.id === id);
    if (idx < 0) throw new OpError(`Item "${id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      throw new OpError(`Index ${index} out of bounds`, "NOT_FOUND");
    }
    return index;
  }
  if (at !== undefined) {
    const idx = items.findIndex((it) => {
      const a = it[tField] ?? it.t ?? 0;
      const b = endField && it[endField] !== undefined ? it[endField] : a;
      return endField && b > a ? at >= a - 1e-6 && at < b + 1e-6 : Math.abs(a - at) < 1e-4;
    });
    if (idx >= 0) return idx;
    throw new OpError(`No item found at t=${at}`, "NOT_FOUND");
  }
  throw new UsageError("Specify id, index, or at");
};

const parseSrtTimestamp = (raw) => {
  const m = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(raw.trim());
  if (!m) throw new UsageError(`Invalid SRT timestamp "${raw}"`);
  return (
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4].padEnd(3, "0")) / 1000
  );
};

const parseSrt = (srtText) => {
  const blocks = stripBom(srtText)
    .trim()
    .split(/\r?\n\s*\r?\n/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trimEnd());
    if (!lines.length) continue;
    const timingLineIdx = lines[0].includes("-->") ? 0 : 1;
    const timingLine = lines[timingLineIdx];
    if (!timingLine || !timingLine.includes("-->")) continue;
    const [a, b] = timingLine.split("-->").map((s) => s.trim());
    const from = round6(parseSrtTimestamp(a));
    const to = round6(parseSrtTimestamp(b));
    const text = lines
      .slice(timingLineIdx + 1)
      .join("\n")
      .trim();
    if (to > from && text) out.push({ from, to, text });
  }
  return out;
};

const wrapWordsToLines = (wordList, maxCharsPerLine) => {
  if (!maxCharsPerLine || maxCharsPerLine <= 0) return [wordList.map((x) => x.w).join(" ")];
  const linesOut = [];
  let line = "";
  for (const w of wordList) {
    const token = String(w.w ?? "");
    if (!line) {
      line = token;
    } else if (line.length + 1 + token.length <= maxCharsPerLine) {
      line += ` ${token}`;
    } else {
      linesOut.push(line);
      line = token;
    }
  }
  if (line) linesOut.push(line);
  return linesOut;
};

const buildVoiceCaptions = (
  words,
  {
    maxWords = 6,
    maxChars = 36,
    minDur = 0.4,
    maxDur = 4.0,
    gapThreshold = 0.35,
    maxLines = 2,
    maxCharsPerLine,
    breakOnSpeaker = true,
    breakAtSentence = true,
    gapFrames = 0,
    fps = 30,
  },
) => {
  if (!words.length) return [];
  const groups = [];
  let cur = [];
  const hasPerLine = typeof maxCharsPerLine === "number" && maxCharsPerLine > 0;
  const lineLimit = Math.max(1, Math.floor(maxLines || 1));
  const effMaxChars = hasPerLine ? Math.max(maxChars, lineLimit * maxCharsPerLine) : maxChars;

  const flush = () => {
    if (cur.length) {
      groups.push(cur);
      cur = [];
    }
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur.at(-1);
    const candidate = [...cur, w];
    const candidateText = candidate.map((x) => x.w).join(" ");
    const span = cur.length ? w.e - cur[0].s : w.e - w.s;
    const gap = prev ? w.s - prev.e : 0;
    const speakerChanged =
      breakOnSpeaker &&
      prev &&
      (prev.speaker !== undefined || w.speaker !== undefined) &&
      prev.speaker !== w.speaker;
    const lineOverflow =
      hasPerLine && wrapWordsToLines(candidate, maxCharsPerLine).length > lineLimit;

    if (
      cur.length > 0 &&
      (speakerChanged ||
        lineOverflow ||
        cur.length >= maxWords ||
        candidateText.length > effMaxChars ||
        span > maxDur ||
        gap > gapThreshold)
    ) {
      flush();
    }
    cur.push(w);
    if (breakAtSentence && /[.!?…]["')\]]*$/.test(w.w)) flush();
  }
  flush();

  const captions = groups.map((ws) => {
    const from = round6(ws[0].s);
    const to = round6(Math.max(from + minDur, ws.at(-1).e));
    const text = hasPerLine
      ? wrapWordsToLines(ws, maxCharsPerLine).join("\n")
      : ws.map((x) => x.w).join(" ");
    const speaker = ws.find((x) => x.speaker !== undefined)?.speaker;
    return { from, to, text, ...(speaker !== undefined ? { speaker } : {}) };
  });

  const gapSec = gapFrames > 0 && fps > 0 ? gapFrames / fps : 0;
  for (let i = 0; i < captions.length - 1; i++) {
    const curCap = captions[i];
    const nextCap = captions[i + 1];
    if (nextCap.from <= curCap.from + 0.05) {
      nextCap.from = round6(curCap.from + Math.max(0.05, minDur));
      if (nextCap.to <= nextCap.from) nextCap.to = round6(nextCap.from + minDur);
    }
    curCap.to =
      gapSec > 0
        ? round6(Math.max(curCap.from + 0.01, nextCap.from - gapSec))
        : nextCap.from;
  }

  return captions;
};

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

const expandHexColor = (hex) => {
  if (typeof hex !== "string") return hex;
  const h = hex.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(h)) {
    return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  }
  return h;
};

const normalizeMarkerColor = (color) => {
  if (color === undefined) return undefined;
  if (typeof color !== "string") throw new UsageError("Marker color must be a string");
  const lower = color.trim().toLowerCase();
  if (MARKER_PRESET_COLORS.has(lower)) return MARKER_PRESET_COLORS.get(lower);
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color.trim())) return expandHexColor(color.trim());
  throw new UsageError(
    `Invalid marker color "${color}": use #RRGGBB or one of [${[...MARKER_PRESET_COLORS.keys()].join(", ")}]`,
  );
};

const tryNormalizeMarkerColor = (color) => {
  if (typeof color !== "string") return undefined;
  const lower = color.trim().toLowerCase();
  if (MARKER_PRESET_COLORS.has(lower)) return MARKER_PRESET_COLORS.get(lower);
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color.trim())) return expandHexColor(color.trim());
  return lower;
};

const csvCellSafe = (val) => {
  let s = val === undefined || val === null ? "" : String(val);
  if (/^\s*[=+\-@]|^[\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
};

const resolveLightKeyIndex = async (keys, params, ctx, { allowGenericId = true } = {}) => {
  const id = allowGenericId ? (params.keyId ?? params.id) : params.keyId;
  const index = params.keyIndex ?? params.index;
  if (id !== undefined) {
    const idx = keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new OpError(`Light key "${id}" not found`, "NOT_FOUND");
    return idx;
  }
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= keys.length) {
      throw new OpError(`Light key index ${index} out of bounds`, "NOT_FOUND");
    }
    return index;
  }
  if (params.at !== undefined) {
    const t = await ctx.resolveTime(params.at, params.clock ?? "scene");
    const idx = keys.findIndex((k) => Math.abs(k.t - t) < 1e-4);
    if (idx >= 0) return idx;
    throw new OpError(`No light key at t=${t}`, "NOT_FOUND");
  }
  if (keys.length === 1) return 0;
  throw new UsageError("Specify keyId, keyIndex, or at to select a light key");
};

const writeLightsPreservingShape = async (ctx, got, keys) => {
  const sorted = [...keys].sort((a, b) => a.t - b.t || Number(!!a.cut) - Number(!!b.cut));
  const nextDoc = Array.isArray(got.data) ? sorted : { ...got.data, keys: sorted };
  await ctx.write("lights", got.version, nextDoc);
  return sorted;
};

const srgbByteToLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

const hexToKelvinApprox = (hex) => {
  const clean = String(hex ?? "#ffffff").trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return 5600;
  const r = srgbByteToLin(parseInt(full.slice(0, 2), 16) / 255);
  const g = srgbByteToLin(parseInt(full.slice(2, 4), 16) / 255);
  const b = srgbByteToLin(parseInt(full.slice(4, 6), 16) / 255);
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const sum = X + Y + Z;
  if (sum <= 1e-6) return 5600;
  const x = X / sum;
  const y = Y / sum;
  const denom = 0.1858 - y;
  if (Math.abs(denom) <= 1e-4) return 5600;
  const n = (x - 0.332) / denom;
  const cct = 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33;
  return Math.max(1000, Math.min(20000, Math.round(cct)));
};

const assertVec3Param = (value, label) => {
  if (!Array.isArray(value) || value.length !== 3 || value.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new UsageError(`${label} must be [x, y, z] finite numbers`);
  }
  return value;
};

const effectiveExposureAtKey = (norm, idx) => {
  const targetKey = norm.keys[idx];
  if (typeof targetKey?.exposure === "number" && Number.isFinite(targetKey.exposure)) {
    return targetKey.exposure;
  }
  const priorAndTarget = norm.keys.filter((k, i) => i === idx || k.t < targetKey.t || (k.t === targetKey.t && !k.cut && !!targetKey.cut));
  return lightsAt({ ...norm, keys: priorAndTarget }, targetKey.t).exposure ?? 1;
};

const resolveKeyRowPath = (docData, params) => {
  if (Array.isArray(params.row)) return params.row;
  if (typeof params.row === "string" && params.row) return params.row.split(".");
  if (typeof params.actor === "string" && params.actor) return [params.actor];
  const rows = keyRows(docData);
  if (rows.length === 1) return rows[0];
  if (!rows.length && isPlainObject(docData)) {
    const keys = Object.keys(docData);
    if (keys.length === 1 && Array.isArray(docData[keys[0]])) return [keys[0]];
  }
  throw new UsageError(
    `Specify row or actor path (available: ${rows.map((r) => r.join(".")).join(", ") || "none"})`,
  );
};

const setAtRowPath = (docData, path, value) => {
  if (!path.length) return value;
  const copy = Array.isArray(docData) ? [...docData] : { ...docData };
  let cur = copy;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    cur[seg] = Array.isArray(cur[seg]) ? [...cur[seg]] : { ...cur[seg] };
    cur = cur[seg];
  }
  cur[path.at(-1)] = value;
  return copy;
};

const PRESET_KINDS = new Set(["cam", "lights", "adjust", "text", "audio"]);

const presetDirOf = (projectDir, dirOverride, kind) => {
  const base = dirOverride ? resolve(projectDir, dirOverride) : join(projectDir, ".studio", "presets");
  return kind ? join(base, kind) : base;
};

const sanitizePresetName = (name) => {
  const clean = String(name ?? "").trim();
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(clean)) {
    throw new UsageError(`Invalid preset name "${name}": use letters, digits, _, ., -`);
  }
  return clean;
};

const retimeOffset = (offset, srcDur, targetDur, mode) => {
  if (mode === "anchorIn") return Math.min(targetDur, Math.max(0, offset));
  if (mode === "anchorOut") return Math.max(0, targetDur - (srcDur - offset));
  return srcDur > 1e-9 ? (offset / srcDur) * targetDur : offset;
};

export const registerSceneLanesCommands = (registry) => {
  registry.register({
    id: "text.list",
    namespace: "text",
    summary: "List text/title/caption items with optional filtering",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const items = got.data.items ?? [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const filtered = items
        .map((it, index) => ({ index, ...it }))
        .filter((it) => {
          if (it.to <= from + 1e-9 || it.from >= to - 1e-9) return false;
          if (params.track !== undefined && (it.track ?? 0) !== params.track) return false;
          if (params.search && !String(it.text ?? "").toLowerCase().includes(params.search.toLowerCase())) {
            return false;
          }
          return true;
        });
      return {
        result: {
          preset: got.data.preset ?? null,
          defaults: got.data.defaults ?? null,
          count: filtered.length,
          total: items.length,
          items: filtered,
        },
      };
    },
  });

  registry.register({
    id: "text.add",
    namespace: "text",
    summary: "Add a text/title/caption item to text.json",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      text: { type: "string" },
      track: { type: "number" },
      id: { type: "string" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
      ...textStyleParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      doc.items ??= [];
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("text.add requires to > from");
      const hasDefaultKind = Boolean(doc.preset || doc.defaults?.kind || params.kind || params.preset);
      const item = {
        ...(params.id ? { id: params.id } : {}),
        from,
        to,
        ...(params.text !== undefined ? { text: params.text } : {}),
        ...(params.track !== undefined ? { track: params.track } : {}),
        ...(hasDefaultKind ? {} : { kind: "text" }),
      };
      for (const k of TEXT_STYLE_KEYS) {
        if (params[k] !== undefined) item[k] = structuredClone(params[k]);
      }
      if (isPlainObject(params.extra)) Object.assign(item, structuredClone(params.extra));
      const effKind = item.kind ?? (item.preset || doc.preset ? "text" : doc.defaults?.kind);
      if (effKind === "text" && item.preset === undefined && !doc.preset && item.read !== false && !item.at) {
        const hasLocked = PRESET_LOCKED_STYLE_KEYS.some(
          (k) => item[k] !== undefined || doc.defaults?.[k] !== undefined,
        );
        item.preset = hasLocked ? null : DEFAULT_TEXT_PRESET;
      }
      doc.items.push(item);
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { index: doc.items.indexOf(item), item } };
    },
  });

  registry.register({
    id: "text.edit",
    namespace: "text",
    summary: "Edit a text item by id, index, or time while preserving custom fields",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      text: { type: "string" },
      track: { type: "number" },
      patch: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
      ...textStyleParams,
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(doc.items ?? [], { id: params.id, index: params.index, at });
      let updated = { ...doc.items[idx] };
      if (isPlainObject(params.patch)) updated = deepMerge(updated, params.patch);
      for (const k of [...TEXT_STYLE_KEYS, "text", "track"]) {
        if (params[k] !== undefined) updated[k] = structuredClone(params[k]);
      }
      if (params.from !== undefined) updated.from = round6(await ctx.resolveTime(params.from, params.clock));
      if (params.to !== undefined) updated.to = round6(await ctx.resolveTime(params.to, params.clock));
      if (isPlainObject(params.extra)) Object.assign(updated, structuredClone(params.extra));
      if (updated.preset === null && !updated.kind && !doc.defaults?.kind) {
        updated.kind = "text";
      }
      doc.items[idx] = updated;
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { index: idx, item: updated } };
    },
  });

  registry.register({
    id: "text.move",
    namespace: "text",
    summary: "Move a text item to a new start time preserving its duration",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      to: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const idx = findItemIndex(doc.items ?? [], params);
      const cur = doc.items[idx];
      const dur = cur.to - cur.from;
      const nf = round6(await ctx.resolveTime(params.to, params.clock));
      const moved = { ...cur, from: nf, to: round6(nf + dur) };
      doc.items[idx] = moved;
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { from: nf, to: round6(nf + dur), item: moved } };
    },
  });

  registry.register({
    id: "text.split",
    namespace: "text",
    summary: "Split a text item at time at (splitting multi-word text proportionally)",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const at = round6(await ctx.resolveTime(params.at, params.clock));
      const idx = findItemIndex(doc.items ?? [], { ...params, at });
      const cur = doc.items[idx];
      if (at <= cur.from + 1e-6 || at >= cur.to - 1e-6) {
        throw new UsageError(`Split time ${at} must lie strictly inside [${cur.from}, ${cur.to}]`);
      }
      const ratio = (at - cur.from) / (cur.to - cur.from);
      const words = String(cur.text ?? "").trim().split(/\s+/).filter(Boolean);
      let leftText = cur.text;
      let rightText = cur.text;
      if (words.length >= 2) {
        const splitWord = Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)));
        leftText = words.slice(0, splitWord).join(" ");
        rightText = words.slice(splitWord).join(" ");
      }
      const left = { ...structuredClone(cur), to: at, ...(leftText !== undefined ? { text: leftText } : {}) };
      const right = {
        ...structuredClone(cur),
        ...(cur.id ? { id: randomUUID() } : {}),
        from: at,
        ...(rightText !== undefined ? { text: rightText } : {}),
      };
      doc.items.splice(idx, 1, left, right);
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { left, right } };
    },
  });

  registry.register({
    id: "text.merge",
    namespace: "text",
    summary: "Merge two text items into one combined span",
    effect: "write",
    params: {
      index: { type: "number", required: true },
      intoIndex: { type: "number" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const bIdx = params.intoIndex ?? params.index + 1;
      const lo = Math.min(params.index, bIdx);
      const hi = Math.max(params.index, bIdx);
      if (!items[lo] || !items[hi] || lo === hi) {
        throw new OpError("Two distinct text items required for text.merge", "NOT_FOUND");
      }
      const a = items[lo];
      const b = items[hi];
      const merged = {
        ...structuredClone(a),
        from: Math.min(a.from, b.from),
        to: Math.max(a.to, b.to),
        text: [a.text, b.text].filter(Boolean).join(" "),
      };
      items.splice(hi, 1);
      items[lo] = merged;
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { index: lo, item: merged } };
    },
  });

  registry.register({
    id: "text.remove",
    namespace: "text",
    summary: "Remove text item(s) by id, index, or [from, to] range",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      let removed = 0;
      if (params.id !== undefined || params.index !== undefined) {
        const idx = findItemIndex(items, params);
        items.splice(idx, 1);
        removed = 1;
      } else {
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        const kept = items.filter((it) => {
          const inSpan = it.to > from + 1e-9 && it.from < to - 1e-9;
          const matchTrack = params.track === undefined || (it.track ?? 0) === params.track;
          if (inSpan && matchTrack) {
            removed++;
            return false;
          }
          return true;
        });
        doc.items = kept;
      }
      await ctx.write("text", got.version, doc);
      return { changed: removed ? ["text"] : [], result: { removed } };
    },
  });

  registry.register({
    id: "text.fromVoice",
    namespace: "text",
    summary: "Generate contiguous half-open [from, to) captions from voice_map.json with line wrapping and speaker styling",
    effect: "write",
    params: {
      voiceMapPath: { type: "string" },
      track: { type: "number", default: 0 },
      kind: { type: "string" },
      preset: { type: ["string", "null"] },
      maxWords: { type: "number", default: 6 },
      maxChars: { type: "number", default: 36 },
      maxLines: { type: "number", default: 2 },
      maxCharsPerLine: { type: "number" },
      breakOnSpeaker: { type: "boolean", default: true },
      breakAtSentence: { type: "boolean", default: true },
      gapFrames: { type: "number", default: 0 },
      fps: { type: "number", default: 30 },
      minDur: { type: "number", default: 0.4 },
      maxDur: { type: "number", default: 4.0 },
      gapThreshold: { type: "number", default: 0.35 },
      replace: { type: "boolean", default: true },
      style: { type: "object" },
      speakerStyles: { type: "object" },
    },
    async run(params, ctx) {
      const vmPath = params.voiceMapPath
        ? assertInsideDir(ctx.projectDir, params.voiceMapPath, "voiceMapPath")
        : join(ctx.projectDir, "renders/live/voice_map.json");
      if (!existsSync(vmPath)) {
        throw new OpError(`voice_map.json not found at "${vmPath}"`, "NOT_FOUND");
      }
      const vm = JSON.parse(stripBom(readFileSync(vmPath, "utf8")));
      const bundle = await ctx.loadTimingBundle();
      const voiceWarp = bundle.edit.voice?.warp ?? [];
      const rawWords = Array.isArray(vm.lines)
        ? vm.lines.flatMap((l) =>
            Array.isArray(l.words)
              ? l.words.map((w) => ({
                  ...w,
                  speaker: w?.speaker ?? l?.speaker,
                }))
              : [],
          )
        : Array.isArray(vm.words)
          ? vm.words
          : [];
      const words = rawWords
        .filter((w) => w && typeof w.w === "string" && Number.isFinite(w.s) && Number.isFinite(w.e))
        .map((w) => ({
          w: w.w,
          s: warp(voiceWarp, w.s, 0, 1),
          e: warp(voiceWarp, w.e, 0, 1),
          ...(w.speaker !== undefined ? { speaker: w.speaker } : {}),
        }));
      if (!words.length) {
        throw new OpError("No aligned words found in voice_map.json", "EMPTY");
      }

      const captions = buildVoiceCaptions(words, {
        maxWords: params.maxWords,
        maxChars: params.maxChars,
        maxLines: params.maxLines,
        maxCharsPerLine: params.maxCharsPerLine,
        breakOnSpeaker: params.breakOnSpeaker,
        breakAtSentence: params.breakAtSentence,
        gapFrames: params.gapFrames,
        fps: params.fps,
        minDur: params.minDur,
        maxDur: params.maxDur,
        gapThreshold: params.gapThreshold,
      });

      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const hasInherited = Boolean(doc.preset || doc.defaults?.kind || params.preset || params.kind);
      const created = captions.flatMap((c) => {
        const spStyle =
          c.speaker !== undefined && isPlainObject(params.speakerStyles?.[c.speaker])
            ? structuredClone(params.speakerStyles[c.speaker])
            : null;
        const entry = {
          ...(params.style ? structuredClone(params.style) : {}),
          ...spStyle,
          ...(params.kind ? { kind: params.kind } : !hasInherited && !spStyle?.kind ? { kind: "text" } : {}),
          ...(params.preset !== undefined ? { preset: params.preset } : {}),
          track: params.track,
          from: c.from,
          to: c.to,
          text: c.text,
          ...(c.speaker !== undefined ? { speaker: c.speaker } : {}),
        };
        const effKind = entry.kind ?? (entry.preset || doc.preset ? "text" : doc.defaults?.kind);
        if (effKind === "text" && entry.preset === undefined && !doc.preset && entry.read !== false && !entry.at) {
          const hasLocked = PRESET_LOCKED_STYLE_KEYS.some(
            (k) => entry[k] !== undefined || doc.defaults?.[k] !== undefined,
          );
          entry.preset = hasLocked ? null : DEFAULT_TEXT_PRESET;
        }
        if (resolveTextItem(entry, doc).stripPunctuation === true) {
          entry.text = stripSubtitlePunctuation(entry.text);
          if (!entry.text) return [];
        }
        return [entry];
      });
      const baseItems = params.replace
        ? (doc.items ?? []).filter((it) => (it.track ?? 0) !== params.track)
        : (doc.items ?? []);
      doc.items = [...baseItems, ...created].sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { count: created.length, items: created } };
    },
  });

  registry.register({
    id: "text.defaults.set",
    namespace: "text",
    summary: "Set top-level preset and/or defaults style fields in text.json",
    effect: "write",
    params: {
      defaults: { type: "object" },
      preset: { type: ["string", "null"] },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      if (params.preset === null) delete doc.preset;
      else if (params.preset !== undefined) doc.preset = params.preset;
      if (params.defaults !== undefined) {
        doc.defaults = deepMerge(doc.defaults ?? {}, params.defaults);
      }
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { preset: doc.preset ?? null, defaults: doc.defaults ?? {} } };
    },
  });

  registry.register({
    id: "text.safeArea.set",
    namespace: "text",
    summary: "Set safeArea on text.defaults or on specific/all text items",
    effect: "write",
    params: {
      safeArea: { type: ["boolean", "object"], required: true },
      index: { type: "number" },
      applyToAll: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      if (params.index !== undefined) {
        if (!doc.items?.[params.index]) throw new OpError("Text item not found", "NOT_FOUND");
        doc.items[params.index].safeArea = structuredClone(params.safeArea);
      } else if (params.applyToAll) {
        doc.items = (doc.items ?? []).map((it) => ({ ...it, safeArea: structuredClone(params.safeArea) }));
      } else {
        doc.defaults = { ...doc.defaults, safeArea: structuredClone(params.safeArea) };
      }
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { safeArea: params.safeArea } };
    },
  });

  registry.register({
    id: "text.style.copy",
    namespace: "text",
    summary: "Copy visual style properties from one text item to target indices",
    effect: "write",
    params: {
      fromIndex: { type: "number", required: true },
      toIndices: { type: "array", required: true },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const src = items[params.fromIndex];
      if (!src) throw new OpError(`Source text item ${params.fromIndex} not found`, "NOT_FOUND");
      let updated = 0;
      for (const ti of params.toIndices) {
        if (!items[ti]) throw new OpError(`Target text item ${ti} not found`, "NOT_FOUND");
        for (const k of TEXT_STYLE_KEYS) {
          if (src[k] !== undefined) items[ti][k] = structuredClone(src[k]);
        }
        updated++;
      }
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { updated } };
    },
  });

  registry.register({
    id: "text.importSrt",
    namespace: "text",
    summary: "Import SRT captions from a file or string into text.json",
    effect: "write",
    params: {
      file: { type: "string" },
      srt: { type: "string" },
      track: { type: "number", default: 0 },
      kind: { type: "string" },
      preset: { type: ["string", "null"] },
      replace: { type: "boolean", default: false },
      style: { type: "object" },
    },
    async run(params, ctx) {
      const raw =
        params.srt ??
        (params.file ? readFileSync(resolve(ctx.projectDir, params.file), "utf8") : null);
      if (!raw) throw new UsageError("Provide file or srt string to text.importSrt");
      const parsed = parseSrt(raw);
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const hasInherited = Boolean(doc.preset || doc.defaults?.kind || params.preset || params.kind);
      const created = parsed.flatMap((c) => {
        const entry = {
          ...(params.style ? structuredClone(params.style) : {}),
          ...(params.kind ? { kind: params.kind } : !hasInherited ? { kind: "text" } : {}),
          ...(params.preset !== undefined ? { preset: params.preset } : {}),
          track: params.track,
          from: c.from,
          to: c.to,
          text: c.text,
        };
        const effKind = entry.kind ?? (entry.preset || doc.preset ? "text" : doc.defaults?.kind);
        if (effKind === "text" && entry.preset === undefined && !doc.preset && entry.read !== false && !entry.at) {
          const hasLocked = PRESET_LOCKED_STYLE_KEYS.some(
            (k) => entry[k] !== undefined || doc.defaults?.[k] !== undefined,
          );
          entry.preset = hasLocked ? null : DEFAULT_TEXT_PRESET;
        }
        if (resolveTextItem(entry, doc).stripPunctuation === true) {
          entry.text = stripSubtitlePunctuation(entry.text);
          if (!entry.text) return [];
        }
        return [entry];
      });
      const base = params.replace
        ? (doc.items ?? []).filter((it) => (it.track ?? 0) !== params.track)
        : (doc.items ?? []);
      doc.items = [...base, ...created].sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { imported: created.length } };
    },
  });

  registry.register({
    id: "text.exportSrt",
    namespace: "text",
    summary: "Export text items to SRT format (and optionally write to file)",
    effect: "read",
    params: {
      file: { type: "string" },
      track: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const list = (got.data.items ?? []).flatMap((it) => {
        if (it.to <= from + 1e-9 || it.from >= to - 1e-9) return [];
        if (params.track !== undefined && (it.track ?? 0) !== params.track) return [];
        const resolved = resolveTextItem(it, got.data);
        if (!resolved.text?.trim()) return [];
        return [{ s: it.from, e: it.to, text: resolved.text }];
      });
      const srtText = srt(list);
      if (params.file && !ctx.dryRun) {
        atomicWriteSync(resolve(ctx.projectDir, params.file), srtText);
      }
      return { result: { count: list.length, srt: srtText, ...(params.file ? { file: params.file } : {}) } };
    },
  });

  registry.register({
    id: "lights.list",
    namespace: "lights",
    summary: "List lighting keyframes",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(got.data);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const keys = norm.keys
        .map((k, index) => ({ index, ...k }))
        .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9);
      return { result: { target: norm.target ?? null, count: keys.length, keys } };
    },
  });

  registry.register({
    id: "lights.add",
    namespace: "lights",
    summary: "Add a lighting keyframe to lights.json",
    effect: "write",
    params: {
      t: { type: "time", required: true },
      id: { type: "string" },
      cut: { type: "boolean" },
      ease: { type: ["string", "array"] },
      preset: { type: ["string", "null"] },
      target: { type: "array" },
      exposure: { type: "number" },
      key: { type: "object" },
      fill: { type: "object" },
      rim: { type: "object" },
      world: { type: "object" },
      fog: { type: "object" },
      practicals: { type: "array" },
      godrays: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.preset && !LIGHT_PRESET_IDS.includes(params.preset)) {
        throw new UsageError(`Unknown light preset "${params.preset}". Available: ${LIGHT_PRESET_IDS.join(", ")}`);
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const t = round6(await ctx.resolveTime(params.t, params.clock));
      const row = {
        id: params.id ?? randomUUID(),
        t,
        ...(params.cut !== undefined ? { cut: params.cut } : {}),
        ...(params.ease !== undefined ? { ease: params.ease } : {}),
        ...(params.preset !== undefined ? { preset: params.preset } : {}),
        ...(params.target !== undefined ? { target: params.target } : {}),
        ...(params.exposure !== undefined ? { exposure: params.exposure } : {}),
        ...(params.key !== undefined ? { key: params.key } : {}),
        ...(params.fill !== undefined ? { fill: params.fill } : {}),
        ...(params.rim !== undefined ? { rim: params.rim } : {}),
        ...(params.world !== undefined ? { world: params.world } : {}),
        ...(params.fog !== undefined ? { fog: params.fog } : {}),
        ...(params.practicals !== undefined ? { practicals: params.practicals } : {}),
        ...(params.godrays !== undefined ? { godrays: params.godrays } : {}),
        ...(isPlainObject(params.extra) ? structuredClone(params.extra) : {}),
      };
      const sorted = await writeLightsPreservingShape(ctx, got, [...norm.keys, row]);
      return { changed: ["lights"], result: { id: row.id, index: sorted.indexOf(row), key: row } };
    },
  });

  registry.register({
    id: "lights.edit",
    namespace: "lights",
    summary: "Edit a lighting keyframe while preserving id and custom fields",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      cut: { type: "boolean" },
      ease: { type: ["string", "array"] },
      preset: { type: ["string", "null"] },
      target: { type: "array" },
      exposure: { type: "number" },
      stops: { type: "number" },
      key: { type: "object" },
      fill: { type: "object" },
      rim: { type: "object" },
      world: { type: "object" },
      fog: { type: "object" },
      practicals: { type: "array" },
      godrays: { type: "object" },
      patch: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (params.exposure !== undefined && params.stops !== undefined) {
        throw new UsageError("Specify either exposure or stops, not both");
      }
      if (params.preset && !LIGHT_PRESET_IDS.includes(params.preset)) {
        throw new UsageError(`Unknown light preset "${params.preset}". Available: ${LIGHT_PRESET_IDS.join(", ")}`);
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx);
      let updated = { ...norm.keys[idx] };
      if (isPlainObject(params.patch)) updated = deepMerge(updated, params.patch);
      for (const k of ["cut", "ease", "preset", "target", "exposure", "key", "fill", "rim", "world", "fog", "practicals", "godrays"]) {
        if (params[k] === undefined) continue;
        updated[k] =
          isPlainObject(params[k]) && isPlainObject(updated[k])
            ? deepMerge(updated[k], params[k])
            : structuredClone(params[k]);
      }
      if (params.stops !== undefined) {
        const baseExp = effectiveExposureAtKey({ ...norm, keys: norm.keys.map((k, i) => (i === idx ? updated : k)) }, idx);
        updated.exposure = round6(stopsToExposure(params.stops, baseExp));
      }
      if (params.t !== undefined) updated.t = round6(await ctx.resolveTime(params.t, params.clock));
      if (isPlainObject(params.extra)) Object.assign(updated, structuredClone(params.extra));
      updated.id = norm.keys[idx].id ?? params.id ?? randomUUID();
      norm.keys[idx] = updated;
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { id: updated.id, key: updated } };
    },
  });

  registry.register({
    id: "lights.delete",
    namespace: "lights",
    summary: "Delete a lighting keyframe",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx);
      const removed = norm.keys[idx];
      norm.keys.splice(idx, 1);
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { deletedId: removed.id ?? null } };
    },
  });

  registry.register({
    id: "lights.preset",
    namespace: "lights",
    summary: "Apply a built-in lighting preset to an existing or new light key",
    effect: "write",
    params: {
      preset: { type: "string", enum: [...LIGHT_PRESET_IDS], required: true },
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      applyState: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const stateCopy = structuredClone(LIGHT_PRESETS[params.preset].state);
      let row;
      if (params.t !== undefined && params.id === undefined && params.index === undefined && params.at === undefined) {
        const t = round6(await ctx.resolveTime(params.t, params.clock));
        row = {
          id: randomUUID(),
          t,
          preset: params.preset,
          ...(params.applyState ? stateCopy : {}),
        };
        norm.keys.push(row);
      } else {
        const idx = await resolveLightKeyIndex(norm.keys, params, ctx);
        row = {
          ...norm.keys[idx],
          ...(params.applyState ? stateCopy : {}),
          preset: params.preset,
        };
        norm.keys[idx] = row;
      }
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { preset: params.preset, key: row } };
    },
  });

  registry.register({
    id: "lights.presets",
    namespace: "lights",
    summary: "List photoreal and legacy lighting presets with mood, Kelvin, ratio, and gobo metadata",
    effect: "read",
    params: {
      photorealOnly: { type: "boolean", default: false },
      search: { type: "string" },
    },
    async run(params) {
      const needle = params.search?.trim().toLowerCase() ?? "";
      const orderedIds = [
        ...LIGHT_PRESET_IDS.filter((id) => id.startsWith("photoreal-")),
        ...LIGHT_PRESET_IDS.filter((id) => !id.startsWith("photoreal-")),
      ];
      const presets = orderedIds
        .map((id) => {
          const p = LIGHT_PRESETS[id];
          const s = p.state;
          const env = s.world.environmentIntensity ?? s.world.ambientIntensity ?? 0.5;
          const ratioDenom = Math.max(0.08, env);
          return {
            id,
            title: p.title,
            tip: p.tip,
            photoreal: id.startsWith("photoreal-"),
            exposure: s.exposure,
            key: {
              enabled: s.key.enabled,
              color: s.key.color,
              kelvin: hexToKelvinApprox(s.key.color),
              intensity: s.key.intensity,
              azimuth: s.key.azimuth,
              elevation: s.key.elevation,
              castShadow: s.key.castShadow,
            },
            world: {
              environmentIntensity: s.world.environmentIntensity ?? null,
              ambientIntensity: s.world.ambientIntensity,
              skyColor: s.world.skyColor,
            },
            fog: {
              mode: s.fog.mode,
              density: s.fog.density,
            },
            negativeFill: s.fill.negativeFill,
            estimatedRatio: Math.round((1 + s.key.intensity / ratioDenom) * 10) / 10,
          };
        })
        .filter((item) => {
          if (params.photorealOnly && !item.photoreal) return false;
          if (needle && !`${item.id} ${item.title} ${item.tip}`.toLowerCase().includes(needle)) return false;
          return true;
        });
      return {
        result: {
          count: presets.length,
          presets,
          kelvinPairs: Object.values(KELVIN_PAIRS),
          gobos: [...GOBO_PRESET_IDS],
        },
      };
    },
  });

  registry.register({
    id: "lights.upstage",
    namespace: "lights",
    summary: "Compute and apply a camera-relative upstage DP rig (from cam.json or explicit camPos) to a light key",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      cut: { type: "boolean" },
      camPos: { type: "array" },
      target: { type: "array" },
      side: { type: "string", enum: ["left", "right"], default: "right" },
      pattern: {
        type: "string",
        enum: ["upstage", "rembrandt", "loop", "split", "butterfly", "silhouette"],
        default: "upstage",
      },
      ratio: { type: ["number", "string"], default: 4 },
      keyIntensity: { type: "number" },
      pair: { type: "string", enum: Object.keys(KELVIN_PAIRS) },
      keyKelvin: { type: "number" },
      fillKelvin: { type: "number" },
      rimKelvin: { type: "number" },
      rim: { type: "boolean", default: false },
      keyElevation: { type: "number" },
      warmEdge: { type: "boolean", default: false },
      indoor: { type: "boolean", default: false },
      exposure: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (typeof params.ratio === "number" && (!Number.isFinite(params.ratio) || params.ratio < 1.5)) {
        throw new UsageError("ratio must be >= 1.5 (e.g. 2, 3, 4, 8, 16) or '4:1'");
      }
      if (typeof params.ratio === "string" && !/^\d+(?:\.\d+)?(?::1)?$/.test(params.ratio.trim())) {
        throw new UsageError(`Invalid ratio "${params.ratio}". Expected 2|3|4|8|16 or "2:1"|"4:1"|"8:1"|"16:1"`);
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      let idx = -1;
      let keyTime = 0;
      if (params.id !== undefined || params.index !== undefined || params.at !== undefined) {
        idx = await resolveLightKeyIndex(norm.keys, params, ctx);
        keyTime = norm.keys[idx].t;
      } else if (params.t !== undefined) {
        keyTime = round6(await ctx.resolveTime(params.t, params.clock));
        idx = norm.keys.findIndex(
          (k) => Math.abs(k.t - keyTime) < 1e-4 && (params.cut === undefined || !!k.cut === params.cut),
        );
      } else if (norm.keys.length === 1) {
        idx = 0;
        keyTime = norm.keys[0].t;
      } else {
        throw new UsageError("Specify t, id, index, or at to select or create a light key");
      }

      const existing = idx >= 0 ? norm.keys[idx] : undefined;
      let sampledPose = null;
      if (params.camPos === undefined) {
        const camGot = await ctx.readOrDefault("cam");
        const camRows = Array.isArray(camGot.data)
          ? camGot.data
          : Array.isArray(camGot.data?.keys)
            ? camGot.data.keys
            : [];
        sampledPose = sampleCamPoseHelper(camRows, keyTime);
      }
      const camPos =
        params.camPos !== undefined
          ? assertVec3Param(params.camPos, "camPos")
          : sampledPose?.p;
      if (!camPos) {
        throw new UsageError("Specify camPos=[x,y,z] or add at least one camera keyframe in cam.json");
      }
      const target =
        params.target !== undefined
          ? assertVec3Param(params.target, "target")
          : existing?.target ?? norm.target ?? sampledPose?.l ?? [0, 1, 0];

      const rig = computeUpstageRig({
        camPos,
        target,
        side: params.side,
        pattern: params.pattern,
        ratio: params.ratio,
        keyIntensity: params.keyIntensity,
        pair: params.pair,
        keyKelvin: params.keyKelvin,
        fillKelvin: params.fillKelvin,
        rimKelvin: params.rimKelvin,
        rim: params.rim,
        keyElevation: params.keyElevation,
        warmEdge: params.warmEdge,
        indoor: params.indoor,
      });

      const updated = {
        id: existing?.id ?? randomUUID(),
        t: existing?.t ?? keyTime,
        ...existing,
        ...(params.cut !== undefined ? { cut: params.cut } : {}),
        ...(params.exposure !== undefined ? { exposure: params.exposure } : {}),
        ...(params.target !== undefined ? { target } : {}),
        key: { ...existing?.key, ...rig.key },
        fill: { ...existing?.fill, ...rig.fill },
        rim: { ...existing?.rim, ...rig.rim },
        world: { ...existing?.world, ...rig.world },
      };
      const nextKeys = [...norm.keys];
      if (idx >= 0) nextKeys[idx] = updated;
      else nextKeys.push(updated);
      await writeLightsPreservingShape(ctx, got, nextKeys);
      return {
        changed: ["lights"],
        result: {
          id: updated.id,
          camPos,
          target,
          deltaAz: rig.deltaAz,
          ratio: rig.ratio,
          key: updated,
        },
      };
    },
  });

  registry.register({
    id: "lights.stops",
    namespace: "lights",
    summary: "Shift a light key exposure by relative EV stops (+1 doubles, -1 halves)",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      stops: { type: "number", required: true },
      base: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!Number.isFinite(params.stops) || params.stops < -12 || params.stops > 12) {
        throw new UsageError("stops must be finite and in [-12, 12]");
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx);
      const prev = norm.keys[idx];
      const previousExposure = params.base ?? effectiveExposureAtKey(norm, idx);
      const exposure = round6(stopsToExposure(params.stops, previousExposure));
      const updated = { ...prev, id: prev.id ?? randomUUID(), exposure };
      norm.keys[idx] = updated;
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return {
        changed: ["lights"],
        result: {
          id: updated.id,
          previousExposure,
          stops: params.stops,
          exposure,
          deltaStopsFromOne: round6(exposureToStops(exposure)),
          key: updated,
        },
      };
    },
  });

  registry.register({
    id: "lights.sun-arc",
    namespace: "lights",
    summary: "Generate physically continuous solar/lunar timelapse lighting keys across [from, to]",
    effect: "write",
    rangePair: true,
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      fromHour: { type: "number", required: true },
      toHour: { type: "number", required: true },
      steps: { type: "number", default: 5 },
      northAzimuth: { type: "number", default: 0 },
      maxElevation: { type: "number", default: 60 },
      overcast: { type: "boolean", default: false },
      cutStart: { type: "boolean", default: false },
      replaceRange: { type: "boolean", default: true },
      preservePracticals: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const steps = Math.round(params.steps);
      if (!Number.isInteger(steps) || steps < 2 || steps > 120) {
        throw new UsageError("steps must be an integer in [2, 120]");
      }
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("lights.sun-arc requires to > from");

      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const priorKey = [...norm.keys]
        .sort((a, b) => a.t - b.t)
        .filter((k) => k.t <= from + 1e-6)
        .at(-1);
      const basePracticals =
        params.preservePracticals && priorKey?.practicals ? structuredClone(priorKey.practicals) : undefined;

      const kept = params.replaceRange
        ? norm.keys.filter((k) => k.t < from - 1e-6 || k.t > to + 1e-6)
        : [...norm.keys];
      const attachPracticals = Boolean(
        basePracticals && (params.cutStart || !kept.some((k) => k.t < from - 1e-6)),
      );

      const created = [];
      const phases = [];
      for (let i = 0; i < steps; i++) {
        const u = i / (steps - 1);
        const t = round6(from + (to - from) * u);
        const hour = params.fromHour + (params.toHour - params.fromHour) * u;
        const arc = sunStateAt(hour, {
          northAzimuth: params.northAzimuth,
          maxElevation: params.maxElevation,
          overcast: params.overcast,
        });
        phases.push(arc.phase);
        created.push({
          id: randomUUID(),
          t,
          ...(i === 0 && params.cutStart ? { cut: true } : {}),
          exposure: arc.exposure,
          key: arc.key,
          world: arc.world,
          fog: {
            mode: "exp2",
            color: arc.fogColor,
            near: 25,
            far: 180,
            density: arc.phase === "night" ? 0.008 : 0.002,
          },
          ...(i === 0 && attachPracticals ? { practicals: basePracticals } : {}),
        });
      }
      await writeLightsPreservingShape(ctx, got, [...kept, ...created]);
      return {
        changed: ["lights"],
        result: { count: created.length, phases, keys: created },
      };
    },
  });

  registry.register({
    id: "lights.practical.add",
    namespace: "lights",
    summary: "Add a practical point, spot, or area light to a light key",
    effect: "write",
    params: {
      keyId: { type: "string" },
      keyIndex: { type: "number" },
      at: { type: "time" },
      id: { type: "string" },
      name: { type: "string" },
      kind: { type: "string", enum: ["point", "spot", "area"], default: "point" },
      practicalAt: { type: "array" },
      target: { type: "array" },
      color: { type: "string", default: "#fff0dc" },
      intensity: { type: "number", default: 12 },
      distance: { type: "number" },
      decay: { type: "number" },
      angle: { type: "number" },
      penumbra: { type: "number" },
      width: { type: "number" },
      height: { type: "number" },
      gobo: { type: "string", enum: [...GOBO_PRESET_IDS] },
      castShadow: { type: "boolean" },
      flicker: { type: ["boolean", "object"] },
      practical: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const requestedKind = isPlainObject(params.practical) ? params.practical.kind : params.kind;
      const requestedGobo = isPlainObject(params.practical) ? params.practical.gobo : params.gobo;
      if (requestedGobo !== undefined && requestedKind !== "spot") {
        throw new UsageError("gobo projection is only supported on kind='spot' practicals");
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx, { allowGenericId: false });
      const isArea = params.kind === "area";
      const p = isPlainObject(params.practical)
        ? structuredClone(params.practical)
        : {
            id: params.id ?? randomUUID(),
            name: params.name ?? "Practical",
            kind: params.kind,
            at: params.practicalAt ?? [0, 2, 0],
            ...(params.target ? { target: params.target } : {}),
            color: params.color,
            intensity: params.intensity,
            ...(isArea
              ? {
                  width: params.width ?? 2,
                  height: params.height ?? 1,
                  ...(params.distance !== undefined ? { distance: params.distance } : {}),
                  ...(params.decay !== undefined ? { decay: params.decay } : {}),
                }
              : {
                  distance: params.distance ?? 12,
                  decay: params.decay ?? 2,
                }),
            ...(params.angle !== undefined ? { angle: params.angle } : {}),
            ...(params.penumbra !== undefined ? { penumbra: params.penumbra } : {}),
            ...(!isArea && params.width !== undefined ? { width: params.width } : {}),
            ...(!isArea && params.height !== undefined ? { height: params.height } : {}),
            ...(params.gobo !== undefined ? { gobo: params.gobo } : {}),
            ...(params.castShadow !== undefined ? { castShadow: params.castShadow } : {}),
            ...(params.flicker !== undefined ? { flicker: params.flicker } : {}),
          };
      p.id ??= randomUUID();
      norm.keys[idx].practicals = [...(norm.keys[idx].practicals ?? []), p];
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { id: p.id, practical: p } };
    },
  });

  registry.register({
    id: "lights.practical.edit",
    namespace: "lights",
    summary: "Edit an existing practical light inside a light key",
    effect: "write",
    params: {
      keyId: { type: "string" },
      keyIndex: { type: "number" },
      at: { type: "time" },
      practicalId: { type: "string", required: true },
      patch: { type: "object" },
      name: { type: "string" },
      kind: { type: "string", enum: ["point", "spot", "area"] },
      practicalAt: { type: "array" },
      target: { type: "array" },
      color: { type: "string" },
      intensity: { type: "number" },
      distance: { type: "number" },
      decay: { type: "number" },
      angle: { type: "number" },
      penumbra: { type: "number" },
      width: { type: "number" },
      height: { type: "number" },
      gobo: { type: ["string", "null"] },
      castShadow: { type: "boolean" },
      flicker: { type: ["boolean", "object"] },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (typeof params.gobo === "string" && !GOBO_PRESET_IDS.includes(params.gobo)) {
        throw new UsageError(`Unknown gobo "${params.gobo}". Available: ${GOBO_PRESET_IDS.join(", ")}`);
      }
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx, { allowGenericId: false });
      const list = norm.keys[idx].practicals ?? [];
      const pIdx = list.findIndex((p) => p.id === params.practicalId);
      if (pIdx < 0) throw new OpError(`Practical "${params.practicalId}" not found`, "NOT_FOUND");
      const nextKind = params.kind ?? list[pIdx].kind;
      if (typeof params.gobo === "string" && nextKind !== "spot") {
        throw new UsageError("gobo projection is only supported on kind='spot' practicals");
      }
      const updated = {
        ...list[pIdx],
        ...(isPlainObject(params.patch) ? params.patch : {}),
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.kind !== undefined ? { kind: params.kind } : {}),
        ...(params.practicalAt !== undefined ? { at: params.practicalAt } : {}),
        ...(params.target !== undefined ? { target: params.target } : {}),
        ...(params.color !== undefined ? { color: params.color } : {}),
        ...(params.intensity !== undefined ? { intensity: params.intensity } : {}),
        ...(params.distance !== undefined ? { distance: params.distance } : {}),
        ...(params.decay !== undefined ? { decay: params.decay } : {}),
        ...(params.angle !== undefined ? { angle: params.angle } : {}),
        ...(params.penumbra !== undefined ? { penumbra: params.penumbra } : {}),
        ...(params.width !== undefined ? { width: params.width } : {}),
        ...(params.height !== undefined ? { height: params.height } : {}),
        ...(typeof params.gobo === "string" ? { gobo: params.gobo } : {}),
        ...(params.castShadow !== undefined ? { castShadow: params.castShadow } : {}),
        ...(params.flicker !== undefined ? { flicker: params.flicker } : {}),
      };
      if (params.gobo === null || nextKind !== "spot") delete updated.gobo;
      list[pIdx] = updated;
      norm.keys[idx].practicals = list;
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { practical: updated } };
    },
  });

  registry.register({
    id: "lights.practical.carry",
    namespace: "lights",
    summary: "Create a motivated fixture + carrier practical pair (ceiling-panel, table-lamp, street-lamp, window-portal, neon-sign, screen, flashlight)",
    effect: "write",
    params: {
      keyId: { type: "string" },
      keyIndex: { type: "number" },
      at: { type: "time" },
      id: { type: "string" },
      name: { type: "string" },
      kind: {
        type: "string",
        enum: ["ceiling-panel", "table-lamp", "street-lamp", "window-portal", "neon-sign", "screen", "flashlight"],
        required: true,
      },
      practicalAt: { type: "array", required: true },
      subjectPos: { type: "array" },
      target: { type: "array" },
      kelvin: { type: "number" },
      color: { type: "string" },
      intensity: { type: "number" },
      width: { type: "number" },
      height: { type: "number" },
      distance: { type: "number" },
      gobo: { type: "string", enum: [...GOBO_PRESET_IDS] },
      castShadow: { type: "boolean" },
      replace: { type: "boolean", default: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx, { allowGenericId: false });
      const created = createMotivatedPractical({
        id: params.id ?? `${params.kind}-${randomUUID().slice(0, 6)}`,
        name: params.name,
        kind: params.kind,
        at: assertVec3Param(params.practicalAt, "practicalAt"),
        ...(params.subjectPos !== undefined ? { subjectPos: assertVec3Param(params.subjectPos, "subjectPos") } : {}),
        ...(params.target !== undefined ? { target: assertVec3Param(params.target, "target") } : {}),
        kelvin: params.kelvin,
        color: params.color,
        intensity: params.intensity,
        width: params.width,
        height: params.height,
        distance: params.distance,
        gobo: params.gobo,
        castShadow: params.castShadow,
      }).map((item) => {
        const clean = Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined));
        return {
          ...clean,
          distance: clean.distance ?? (clean.kind === "area" ? 0 : 12),
          decay: clean.decay ?? 2,
        };
      });
      const createdIds = new Set(created.map((p) => p.id));
      const existing = norm.keys[idx].practicals ?? [];
      const base = params.replace ? existing.filter((p) => !createdIds.has(p.id)) : existing;
      norm.keys[idx].practicals = [...base, ...created];
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return {
        changed: ["lights"],
        result: { addedCount: created.length, practicals: created, key: norm.keys[idx] },
      };
    },
  });

  registry.register({
    id: "lights.practical.remove",
    namespace: "lights",
    summary: "Remove a practical light from a light key",
    effect: "write",
    params: {
      keyId: { type: "string" },
      keyIndex: { type: "number" },
      at: { type: "time" },
      practicalId: { type: "string", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("lights");
      const norm = normalizeLightsDoc(structuredClone(got.data));
      const idx = await resolveLightKeyIndex(norm.keys, params, ctx, { allowGenericId: false });
      const before = (norm.keys[idx].practicals ?? []).length;
      norm.keys[idx].practicals = (norm.keys[idx].practicals ?? []).filter(
        (p) => p.id !== params.practicalId,
      );
      if (norm.keys[idx].practicals.length === before) {
        throw new OpError(`Practical "${params.practicalId}" not found`, "NOT_FOUND");
      }
      await writeLightsPreservingShape(ctx, got, norm.keys);
      return { changed: ["lights"], result: { removedId: params.practicalId } };
    },
  });

  const lightSections = [
    {
      sub: "fog",
      sectionParams: {
        mode: { type: "string", enum: ["none", "linear", "exp2"] },
        color: { type: "string" },
        near: { type: "number" },
        far: { type: "number" },
        density: { type: "number" },
      },
    },
    {
      sub: "world",
      sectionParams: {
        skyColor: { type: "string" },
        groundColor: { type: "string" },
        ambientIntensity: { type: "number" },
        environmentIntensity: { type: "number" },
        background: { type: ["string", "null"] },
      },
    },
    {
      sub: "godrays",
      sectionParams: {
        enabled: { type: "boolean" },
        density: { type: "number" },
        maxDensity: { type: "number" },
        edgeStrength: { type: "number" },
        edgeRadius: { type: "number" },
        raymarchSteps: { type: "number" },
        blur: { type: "boolean" },
        weight: { type: "number" },
        color: { type: "string" },
      },
    },
  ];
  for (const { sub, sectionParams } of lightSections) {
    registry.register({
      id: `lights.${sub}.set`,
      namespace: "lights",
      summary: `Configure ${sub} lighting properties on a light key`,
      effect: "write",
      params: {
        keyId: { type: "string" },
        keyIndex: { type: "number" },
        at: { type: "time" },
        clock: { type: "string", default: "scene" },
        ...sectionParams,
      },
      async run(params, ctx) {
        const got = await ctx.readOrDefault("lights");
        const norm = normalizeLightsDoc(structuredClone(got.data));
        const idx = await resolveLightKeyIndex(norm.keys, params, ctx, { allowGenericId: false });
        const patch = {};
        for (const k of Object.keys(sectionParams)) {
          if (params[k] !== undefined) patch[k] = params[k];
        }
        norm.keys[idx][sub] = { ...norm.keys[idx][sub], ...patch };
        await writeLightsPreservingShape(ctx, got, norm.keys);
        return { changed: ["lights"], result: { keyId: norm.keys[idx].id ?? null, [sub]: norm.keys[idx][sub] } };
      },
    });
  }

  registry.register({
    id: "adjust.list",
    namespace: "adjust",
    summary: "List color/grade adjustment items in adjust.json",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("adjustment");
      const items = got.data.items ?? [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const filtered = items
        .map((it, index) => ({ index, ...it }))
        .filter((it) => {
          if (it.to <= from + 1e-9 || it.from >= to - 1e-9) return false;
          if (params.track !== undefined && it.track !== params.track) return false;
          if (params.search && !it.name.toLowerCase().includes(params.search.toLowerCase())) return false;
          return true;
        });
      return { result: { count: filtered.length, items: filtered } };
    },
  });

  registry.register({
    id: "adjust.add",
    namespace: "adjust",
    summary: "Add a color grade adjustment clip to adjust.json",
    effect: "write",
    params: {
      id: { type: "string" },
      name: { type: "string", default: "Grade" },
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      track: { type: "number", default: 0 },
      grade: { type: "object" },
      look: { type: "string" },
      basic: { type: "object" },
      hsl: { type: "object" },
      curves: { type: "object" },
      wheels: { type: "object" },
      lut: { type: "object" },
      enabled: { type: "boolean" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      doc.items ??= [];
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("adjust.add requires to > from");
      const grade = {
        ...(isPlainObject(params.grade) ? structuredClone(params.grade) : {}),
        ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
        ...(params.look !== undefined ? { look: params.look } : {}),
        ...(params.basic !== undefined ? { basic: params.basic } : {}),
        ...(params.hsl !== undefined ? { hsl: params.hsl } : {}),
        ...(params.curves !== undefined ? { curves: params.curves } : {}),
        ...(params.wheels !== undefined ? { wheels: params.wheels } : {}),
        ...(params.lut !== undefined ? { lut: params.lut } : {}),
      };
      const item = {
        id: params.id ?? randomUUID(),
        name: params.name,
        from,
        to,
        track: params.track,
        grade,
        ...(isPlainObject(params.extra) ? structuredClone(params.extra) : {}),
      };
      doc.items.push(item);
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("adjustment", got.version, doc);
      return { changed: ["adjustment"], result: { id: item.id, item } };
    },
  });

  registry.register({
    id: "adjust.edit",
    namespace: "adjust",
    summary: "Edit an adjustment clip by id or index",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      name: { type: "string" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      grade: { type: "object" },
      look: { type: "string" },
      basic: { type: "object" },
      hsl: { type: "object" },
      curves: { type: "object" },
      wheels: { type: "object" },
      lut: { type: "object" },
      enabled: { type: "boolean" },
      patch: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      const idx = findItemIndex(doc.items ?? [], params);
      let cur = { ...doc.items[idx] };
      if (isPlainObject(params.patch)) cur = deepMerge(cur, params.patch);
      if (params.name !== undefined) cur.name = params.name;
      if (params.track !== undefined) cur.track = params.track;
      if (params.from !== undefined) cur.from = round6(await ctx.resolveTime(params.from, params.clock));
      if (params.to !== undefined) cur.to = round6(await ctx.resolveTime(params.to, params.clock));
      const gradePatch = {
        ...(isPlainObject(params.grade) ? params.grade : {}),
        ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
        ...(params.look !== undefined ? { look: params.look } : {}),
        ...(params.basic !== undefined ? { basic: params.basic } : {}),
        ...(params.hsl !== undefined ? { hsl: params.hsl } : {}),
        ...(params.curves !== undefined ? { curves: params.curves } : {}),
        ...(params.wheels !== undefined ? { wheels: params.wheels } : {}),
        ...(params.lut !== undefined ? { lut: params.lut } : {}),
      };
      cur.grade = deepMerge(cur.grade ?? {}, gradePatch);
      if (isPlainObject(params.extra)) Object.assign(cur, structuredClone(params.extra));
      doc.items[idx] = cur;
      await ctx.write("adjustment", got.version, doc);
      return { changed: ["adjustment"], result: { id: cur.id, item: cur } };
    },
  });

  registry.register({
    id: "adjust.remove",
    namespace: "adjust",
    summary: "Remove adjustment clip(s) by id, index, or range",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      let removed = 0;
      if (params.id !== undefined || params.index !== undefined) {
        const idx = findItemIndex(items, params);
        items.splice(idx, 1);
        removed = 1;
      } else {
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        doc.items = items.filter((it) => {
          const hit =
            it.to > from + 1e-9 &&
            it.from < to - 1e-9 &&
            (params.track === undefined || it.track === params.track);
          if (hit) removed++;
          return !hit;
        });
      }
      await ctx.write("adjustment", got.version, doc);
      return { changed: removed ? ["adjustment"] : [], result: { removed } };
    },
  });

  registry.register({
    id: "adjust.preset.apply",
    namespace: "adjust",
    summary: "Apply a built-in look preset (docu-clean, teal-amber, noir-slate, etc.) to an adjustment clip",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      look: { type: "string", enum: [...LOOK_IDS] },
      presetId: { type: "string" },
      name: { type: "string" },
      grade: { type: "object" },
    },
    async run(params, ctx) {
      const lookId = params.look ?? params.presetId;
      if (!lookId && !params.grade) {
        throw new UsageError(`Specify look (${LOOK_IDS.join(", ")}) or grade`);
      }
      const presetGrade = lookId && LOOKS[lookId] ? structuredClone(LOOKS[lookId].grade) : {};
      const got = await ctx.readOrDefault("adjustment");
      const doc = structuredClone(got.data);
      const idx = findItemIndex(doc.items ?? [], params);
      doc.items[idx].grade = deepMerge(
        deepMerge(doc.items[idx].grade ?? {}, presetGrade),
        params.grade ?? {},
      );
      if (lookId) doc.items[idx].grade.look = lookId;
      if (params.name) doc.items[idx].name = params.name;
      await ctx.write("adjustment", got.version, doc);
      return { changed: ["adjustment"], result: { id: doc.items[idx].id, item: doc.items[idx] } };
    },
  });

  registry.register({
    id: "keys.list",
    namespace: "keys",
    summary: "List timed key rows in face, steve, placed, or any keyFiles document",
    effect: "read",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const paths =
        params.row !== undefined || params.actor !== undefined
          ? [resolveKeyRowPath(got.data, params)]
          : keyRows(got.data);
      const rows = {};
      for (const path of paths) {
        const arr = rowAt(got.data, path);
        if (!Array.isArray(arr)) continue;
        rows[path.join(".")] = arr
          .map((k, index) => ({ index, ...k }))
          .filter((k) => k.t >= from - 1e-9 && k.t <= to + 1e-9);
      }
      return { result: { doc: canonical, paths: paths.map((p) => p.join(".")), rows } };
    },
  });

  registry.register({
    id: "keys.inspect",
    namespace: "keys",
    summary: "Inspect keyFiles structure or sample keys near time at",
    effect: "read",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const paths =
        params.row !== undefined || params.actor !== undefined
          ? [resolveKeyRowPath(got.data, params)]
          : keyRows(got.data);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : null;
      const summary = {};
      for (const p of paths) {
        const arr = rowAt(got.data, p);
        if (!Array.isArray(arr)) continue;
        const active = at !== null ? arr.findLast((k) => k.t <= at + 1e-9) ?? arr[0] ?? null : null;
        const next = at !== null ? arr.find((k) => k.t > at + 1e-9) ?? null : null;
        summary[p.join(".")] = {
          count: arr.length,
          ...(at !== null ? { at, active, next } : { keys: arr }),
        };
      }
      return { result: { doc: canonical, data: got.data, summary } };
    },
  });

  registry.register({
    id: "keys.add",
    namespace: "keys",
    summary: "Add a timed keyframe to a keyFiles array (e.g. face.steve, steve.moves, placed.<id>.keys)",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      t: { type: "time", required: true },
      key: { type: "object" },
      id: { type: "string" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const path = resolveKeyRowPath(got.data, params);
      const arr = [...(rowAt(got.data, path) ?? [])];
      const t = round6(await ctx.resolveTime(params.t, params.clock));
      const newKey = {
        ...(isPlainObject(params.key) ? structuredClone(params.key) : {}),
        ...(params.id ? { id: params.id } : {}),
        ...(isPlainObject(params.extra) ? structuredClone(params.extra) : {}),
        t,
      };
      arr.push(newKey);
      arr.sort((a, b) => a.t - b.t);
      const nextDoc = setAtRowPath(got.data, path, arr);
      await ctx.write(canonical, got.version, nextDoc);
      return {
        changed: [canonical],
        result: { doc: canonical, path: path.join("."), index: arr.indexOf(newKey), key: newKey },
      };
    },
  });

  registry.register({
    id: "keys.edit",
    namespace: "keys",
    summary: "Edit a keyframe inside a keyFiles array preserving custom fields",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      t: { type: "time" },
      patch: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const path = resolveKeyRowPath(got.data, params);
      const arr = structuredClone(rowAt(got.data, path) ?? []);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(arr, { id: params.id, index: params.index, at }, { tField: "t", endField: null });
      let updated = { ...arr[idx] };
      if (isPlainObject(params.patch)) updated = deepMerge(updated, params.patch);
      if (isPlainObject(params.extra)) Object.assign(updated, structuredClone(params.extra));
      if (params.t !== undefined) updated.t = round6(await ctx.resolveTime(params.t, params.clock));
      arr[idx] = updated;
      arr.sort((a, b) => a.t - b.t);
      const nextDoc = setAtRowPath(got.data, path, arr);
      await ctx.write(canonical, got.version, nextDoc);
      return { changed: [canonical], result: { doc: canonical, path: path.join("."), key: updated } };
    },
  });

  registry.register({
    id: "keys.move",
    namespace: "keys",
    summary: "Move a keyframe inside a keyFiles array to a new time",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      to: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const path = resolveKeyRowPath(got.data, params);
      const arr = structuredClone(rowAt(got.data, path) ?? []);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(arr, { id: params.id, index: params.index, at }, { tField: "t", endField: null });
      const toT = round6(await ctx.resolveTime(params.to, params.clock));
      arr[idx].t = toT;
      arr.sort((a, b) => a.t - b.t);
      const nextDoc = setAtRowPath(got.data, path, arr);
      await ctx.write(canonical, got.version, nextDoc);
      return { changed: [canonical], result: { doc: canonical, path: path.join("."), to: toT } };
    },
  });

  registry.register({
    id: "keys.shift",
    namespace: "keys",
    summary: "Shift keyframes in a keyFiles array by delta seconds",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      delta: { type: "number", required: true },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const path = resolveKeyRowPath(got.data, params);
      const arr = structuredClone(rowAt(got.data, path) ?? []);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      let shifted = 0;
      for (const k of arr) {
        if (k.t >= from - 1e-9 && k.t <= to + 1e-9) {
          const nt = round6(k.t + params.delta);
          if (nt < 0) throw new OpError(`Shift moves key ${k.t} below 0`, "NEGATIVE_TIME");
          k.t = nt;
          shifted++;
        }
      }
      arr.sort((a, b) => a.t - b.t);
      const nextDoc = setAtRowPath(got.data, path, arr);
      await ctx.write(canonical, got.version, nextDoc);
      return { changed: shifted ? [canonical] : [], result: { doc: canonical, path: path.join("."), shifted } };
    },
  });

  registry.register({
    id: "keys.delete",
    namespace: "keys",
    summary: "Delete a keyframe from a keyFiles array (respecting requiredKeyRows)",
    effect: "write",
    params: {
      doc: { type: "string", required: true },
      row: { type: ["string", "array"] },
      actor: { type: "string" },
      index: { type: "number" },
      id: { type: "string" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.readOrDefault(canonical);
      const path = resolveKeyRowPath(got.data, params);
      const arr = structuredClone(rowAt(got.data, path) ?? []);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(arr, { id: params.id, index: params.index, at }, { tField: "t", endField: null });
      arr.splice(idx, 1);
      const nextDoc = setAtRowPath(got.data, path, arr);
      await ctx.write(canonical, got.version, nextDoc);
      return { changed: [canonical], result: { doc: canonical, path: path.join("."), deletedIndex: idx } };
    },
  });

  registry.register({
    id: "markers.list",
    namespace: "markers",
    summary: "List point and range markers in markers.json with color and kind filters",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      kind: { type: "string", enum: MARKER_KINDS },
      kinds: { type: "array" },
      color: { type: "string" },
      colors: { type: "array" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const kindSet = new Set([
        ...(params.kind ? [params.kind] : []),
        ...(Array.isArray(params.kinds) ? params.kinds : []),
      ]);
      const colorSet = new Set(
        [
          ...(params.color ? [params.color] : []),
          ...(Array.isArray(params.colors) ? params.colors : []),
        ].map((c) => normalizeMarkerColor(c).toLowerCase()),
      );
      const filtered = items
        .map((m, index) => ({ index, ...m }))
        .filter((m) => {
          const mf = m.from ?? m.t ?? 0;
          const mt = m.to ?? (m.duration !== undefined ? mf + m.duration : mf);
          if (mt < from - 1e-9 || mf > to + 1e-9) return false;
          if (kindSet.size && !kindSet.has(m.kind ?? "comment")) return false;
          if (colorSet.size) {
            const norm = tryNormalizeMarkerColor(m.color);
            if (!norm || !colorSet.has(norm.toLowerCase())) return false;
          }
          if (
            params.search &&
            !`${m.name ?? ""} ${m.comment ?? ""} ${m.author ?? ""} ${m.url ?? ""}`
              .toLowerCase()
              .includes(params.search.toLowerCase())
          ) {
            return false;
          }
          return true;
        });
      return { result: { count: filtered.length, items: filtered } };
    },
  });

  registry.register({
    id: "markers.add",
    namespace: "markers",
    summary: "Add a point or range marker to markers.json",
    effect: "write",
    params: {
      t: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      duration: { type: "number" },
      name: { type: "string", default: "" },
      comment: { type: "string" },
      kind: { type: "string", enum: MARKER_KINDS, default: "comment" },
      color: { type: "string" },
      author: { type: "string" },
      url: { type: "string" },
      id: { type: "string" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const startRaw = params.from ?? params.t;
      if (startRaw === undefined) {
        throw new UsageError("markers.add requires t or from");
      }
      const start = round6(await ctx.resolveTime(startRaw, params.clock));
      let duration = params.duration;
      if (params.to !== undefined) {
        const end = round6(await ctx.resolveTime(params.to, params.clock));
        if (end < start) throw new UsageError("markers.add requires to >= from");
        duration = round6(end - start);
      }
      const color = normalizeMarkerColor(params.color);
      const marker = {
        id: params.id ?? randomUUID(),
        t: start,
        ...(duration !== undefined && duration > 0 ? { duration } : {}),
        name: params.name,
        kind: params.kind,
        ...(params.comment !== undefined ? { comment: params.comment } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(params.author !== undefined ? { author: params.author } : {}),
        ...(params.url !== undefined ? { url: params.url } : {}),
        ...(isPlainObject(params.extra) ? structuredClone(params.extra) : {}),
      };
      const got = await ctx.readOrDefault("markers");
      const items = structuredClone(Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : []);
      items.push(marker);
      items.sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
      const nextDoc = Array.isArray(got.data) ? items : { ...got.data, items };
      await ctx.write("markers", got.version, nextDoc);
      return { changed: ["markers"], result: { id: marker.id, marker } };
    },
  });

  registry.register({
    id: "markers.edit",
    namespace: "markers",
    summary: "Edit an existing marker by id, index, or time",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      t: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      duration: { type: "number" },
      name: { type: "string" },
      comment: { type: "string" },
      kind: { type: "string", enum: MARKER_KINDS },
      color: { type: "string" },
      author: { type: "string" },
      url: { type: "string" },
      patch: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = structuredClone(Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : []);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(items, { id: params.id, index: params.index, at }, { tField: "t", endField: null });
      let cur = { ...items[idx] };
      if (isPlainObject(params.patch)) cur = deepMerge(cur, params.patch);
      for (const k of ["name", "comment", "kind", "author", "url", "duration"]) {
        if (params[k] !== undefined) cur[k] = params[k];
      }
      if (params.color !== undefined) cur.color = normalizeMarkerColor(params.color);
      const startRaw = params.from ?? params.t;
      if (startRaw !== undefined) cur.t = round6(await ctx.resolveTime(startRaw, params.clock));
      if (params.to !== undefined) {
        const end = round6(await ctx.resolveTime(params.to, params.clock));
        cur.duration = Math.max(0, round6(end - (cur.t ?? 0)));
      }
      items[idx] = cur;
      items.sort((a, b) => (a.t ?? a.from ?? 0) - (b.t ?? b.from ?? 0));
      const nextDoc = Array.isArray(got.data) ? items : { ...got.data, items };
      await ctx.write("markers", got.version, nextDoc);
      return { changed: ["markers"], result: { id: cur.id, marker: cur } };
    },
  });

  registry.register({
    id: "markers.delete",
    namespace: "markers",
    summary: "Delete a marker by id, index, or time",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = structuredClone(Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : []);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(items, { id: params.id, index: params.index, at }, { tField: "t", endField: null });
      const removed = items[idx];
      items.splice(idx, 1);
      const nextDoc = Array.isArray(got.data) ? items : { ...got.data, items };
      await ctx.write("markers", got.version, nextDoc);
      return { changed: ["markers"], result: { deletedId: removed.id ?? null } };
    },
  });

  registry.register({
    id: "markers.clear",
    namespace: "markers",
    summary: "Clear markers optionally filtered by kind, color, or time range",
    effect: "write",
    params: {
      kind: { type: "string", enum: MARKER_KINDS },
      color: { type: "string" },
      from: { type: "time" },
      to: { type: "time" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = structuredClone(Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : []);
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const colorFilter = params.color ? normalizeMarkerColor(params.color) : undefined;
      let removed = 0;
      const kept = items.filter((m) => {
        const mt = m.t ?? m.from ?? 0;
        const match =
          mt >= from - 1e-9 &&
          mt <= to + 1e-9 &&
          (!params.kind || m.kind === params.kind) &&
          (!colorFilter || m.color?.toLowerCase() === colorFilter.toLowerCase());
        if (match) removed++;
        return !match;
      });
      const nextDoc = Array.isArray(got.data) ? kept : { ...got.data, items: kept };
      await ctx.write("markers", got.version, nextDoc);
      return { changed: removed ? ["markers"] : [], result: { removed } };
    },
  });

  registry.register({
    id: "markers.ripple",
    namespace: "markers",
    summary: "Ripple-shift markers at >= at by delta seconds",
    effect: "write",
    params: {
      at: { type: "time", required: true },
      delta: { type: "number", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = structuredClone(Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : []);
      const at = await ctx.resolveTime(params.at, params.clock);
      let shifted = 0;
      for (const m of items) {
        const t = m.t ?? m.from ?? 0;
        if (t >= at - 1e-9) {
          const nt = round6(t + params.delta);
          if (nt < 0) throw new OpError(`Marker shift moves ${t} below 0`, "NEGATIVE_TIME");
          if (m.t !== undefined) m.t = nt;
          else m.from = nt;
          shifted++;
        }
      }
      const nextDoc = Array.isArray(got.data) ? items : { ...got.data, items };
      await ctx.write("markers", got.version, nextDoc);
      return { changed: shifted ? ["markers"] : [], result: { shifted } };
    },
  });

  registry.register({
    id: "markers.exportCsv",
    namespace: "markers",
    summary: "Export markers as RFC4180 CSV with formula-injection escaping",
    effect: "read",
    params: {
      file: { type: "string" },
      from: { type: "time" },
      to: { type: "time" },
      kind: { type: "string", enum: MARKER_KINDS },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("markers");
      const items = Array.isArray(got.data?.items) ? got.data.items : Array.isArray(got.data) ? got.data : [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const filtered = items.filter((m) => {
        const t = m.t ?? m.from ?? 0;
        if (t < from - 1e-9 || t > to + 1e-9) return false;
        if (params.kind && m.kind !== params.kind) return false;
        return true;
      });
      const headers = ["id", "name", "kind", "t", "duration", "color", "author", "url", "comment"];
      const rows = [
        headers.join(","),
        ...filtered.map((m) =>
          [
            m.id ?? "",
            m.name ?? "",
            m.kind ?? "comment",
            m.t ?? m.from ?? 0,
            m.duration ?? (m.to !== undefined && m.from !== undefined ? round6(m.to - m.from) : 0),
            m.color ?? "",
            m.author ?? "",
            m.url ?? "",
            m.comment ?? "",
          ]
            .map(csvCellSafe)
            .join(","),
        ),
      ];
      const csv = rows.join("\r\n") + "\r\n";
      if (params.file && !ctx.dryRun) {
        atomicWriteSync(resolve(ctx.projectDir, params.file), csv);
      }
      return { result: { count: filtered.length, csv, ...(params.file ? { file: params.file } : {}) } };
    },
  });

  registry.register({
    id: "presets.list",
    namespace: "presets",
    summary: "List saved reusable timeline presets under .studio/presets/ or --dir",
    effect: "read",
    params: {
      kind: { type: "string", enum: [...PRESET_KINDS] },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const kinds = params.kind ? [params.kind] : [...PRESET_KINDS];
      const presets = [];
      for (const k of kinds) {
        const d = presetDirOf(ctx.projectDir, params.dir, k);
        if (!existsSync(d)) continue;
        for (const f of readdirSync(d)) {
          if (!f.endsWith(".json")) continue;
          try {
            const parsed = JSON.parse(stripBom(readFileSync(join(d, f), "utf8")));
            presets.push({
              kind: k,
              name: parsed.name ?? f.slice(0, -5),
              spanDuration: parsed.spanDuration ?? 0,
              createdAt: parsed.createdAt ?? null,
              file: join(d, f),
            });
          } catch {}
        }
      }
      return { result: { count: presets.length, presets } };
    },
  });

  registry.register({
    id: "presets.save",
    namespace: "presets",
    summary: "Save reusable JSON preset from a timeline span or payload",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      kind: { type: "string", enum: [...PRESET_KINDS], required: true },
      dir: { type: "string" },
      from: { type: "time" },
      to: { type: "time" },
      ids: { type: "array" },
      indices: { type: "array" },
      data: { type: ["object", "array"] },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const name = sanitizePresetName(params.name);
      const kind = params.kind;
      const docName = kind === "audio" ? "sound" : kind === "adjust" ? "adjustment" : kind;
      let payload = params.data;
      let spanDuration = 0;

      if (payload === undefined) {
        const got = await ctx.readOrDefault(docName);
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        const idSet = Array.isArray(params.ids) ? new Set(params.ids) : null;
        const idxSet = Array.isArray(params.indices) ? new Set(params.indices) : null;

        if (kind === "cam" || kind === "lights") {
          const rows = kind === "cam" ? (got.data ?? []) : (normalizeLightsDoc(got.data).keys);
          const picked = rows.filter(
            (r, i) =>
              r.t >= from - 1e-9 &&
              r.t <= to + 1e-9 &&
              (!idSet || idSet.has(r.id)) &&
              (!idxSet || idxSet.has(i)),
          );
          if (!picked.length) throw new OpError("No keys matched to save preset", "EMPTY");
          const baseT = Number.isFinite(from) ? from : picked[0].t;
          const endT = Number.isFinite(to) ? to : picked.at(-1).t;
          spanDuration = Math.max(0, round6(endT - baseT));
          payload = picked.map((r) => ({ ...structuredClone(r), offset: round6(r.t - baseT) }));
        } else if (kind === "adjust" || kind === "text") {
          const items = (got.data.items ?? []).filter(
            (it, i) =>
              it.to > from + 1e-9 &&
              it.from < to - 1e-9 &&
              (!idSet || idSet.has(it.id)) &&
              (!idxSet || idxSet.has(i)),
          );
          if (!items.length) throw new OpError("No items matched to save preset", "EMPTY");
          const baseT = Number.isFinite(from) ? from : Math.min(...items.map((it) => it.from));
          const endT = Number.isFinite(to) ? to : Math.max(...items.map((it) => it.to));
          spanDuration = Math.max(0.01, round6(endT - baseT));
          payload = items.map((it) => ({
            ...structuredClone(it),
            offsetFrom: round6(it.from - baseT),
            offsetTo: round6(it.to - baseT),
          }));
        } else if (kind === "audio") {
          const beds = (got.data.beds ?? []).filter(
            (b, i) =>
              b.to > from + 1e-9 &&
              b.from < to - 1e-9 &&
              (!idSet || idSet.has(b.id)) &&
              (!idxSet || idxSet.has(i)),
          );
          const sfx = (got.data.sfx ?? []).filter(
            (s, i) =>
              s.at >= from - 1e-9 &&
              s.at <= to + 1e-9 &&
              (!idSet || idSet.has(s.id)) &&
              (!idxSet || idxSet.has(i)),
          );
          const allStarts = [...beds.map((b) => b.from), ...sfx.map((s) => s.at)];
          const allEnds = [...beds.map((b) => b.to), ...sfx.map((s) => s.at + (s.length ?? 0))];
          if (!allStarts.length) throw new OpError("No audio clips matched to save preset", "EMPTY");
          const baseT = Number.isFinite(from) ? from : Math.min(...allStarts);
          const endT = Number.isFinite(to) ? to : Math.max(...allEnds);
          spanDuration = Math.max(0.01, round6(endT - baseT));
          payload = {
            beds: beds.map((b) => ({
              ...structuredClone(b),
              offsetFrom: round6(b.from - baseT),
              offsetTo: round6(b.to - baseT),
              ...(Array.isArray(b.gainKeys)
                ? {
                    gainKeys: b.gainKeys.map((gk) => ({
                      ...gk,
                      offset: round6(gk.t),
                    })),
                  }
                : {}),
            })),
            sfx: sfx.map((s) => ({ ...structuredClone(s), offset: round6(s.at - baseT) })),
          };
        }
      }

      const preset = {
        name,
        kind,
        spanDuration,
        createdAt: new Date().toISOString(),
        data: payload,
      };
      const outDir = presetDirOf(ctx.projectDir, params.dir, kind);
      const file = join(outDir, `${name}.json`);
      if (!ctx.dryRun) {
        mkdirSync(outDir, { recursive: true });
        atomicWriteSync(file, JSON.stringify(preset, null, 2) + "\n");
      }
      return { changed: [], result: { name, kind, file, spanDuration } };
    },
  });

  registry.register({
    id: "presets.apply",
    namespace: "presets",
    summary: "Apply a saved preset with keyframe retiming (scale|anchorIn|anchorOut) and additive merging",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      kind: { type: "string", enum: [...PRESET_KINDS], required: true },
      dir: { type: "string" },
      at: { type: "time", default: 0 },
      from: { type: "time" },
      to: { type: "time" },
      duration: { type: "number" },
      retime: { type: "string", enum: ["scale", "anchorIn", "anchorOut"], default: "scale" },
      additive: { type: "boolean", default: true },
      targetId: { type: "string" },
      targetIndex: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const name = sanitizePresetName(params.name);
      const kind = params.kind;
      const file = join(presetDirOf(ctx.projectDir, params.dir, kind), `${name}.json`);
      if (!existsSync(file)) throw new OpError(`Preset "${kind}/${name}" not found`, "NOT_FOUND");
      const preset = JSON.parse(stripBom(readFileSync(file, "utf8")));
      const docName = kind === "audio" ? "sound" : kind === "adjust" ? "adjustment" : kind;
      const got = await ctx.readOrDefault(docName);

      const from =
        params.from !== undefined
          ? await ctx.resolveTime(params.from, params.clock)
          : await ctx.resolveTime(params.at, params.clock);
      const srcDur = preset.spanDuration || 1;
      const targetDur =
        params.to !== undefined
          ? Math.max(0.01, (await ctx.resolveTime(params.to, params.clock)) - from)
          : (params.duration ?? srcDur);

      if (kind === "cam" || kind === "lights") {
        const rows = Array.isArray(preset.data) ? preset.data : [];
        const incoming = rows.map((r) => {
          const copy = structuredClone(r);
          delete copy.offset;
          copy.id = randomUUID();
          copy.t = round6(from + retimeOffset(r.offset ?? 0, srcDur, targetDur, params.retime));
          return copy;
        });
        if (kind === "cam") {
          const base = params.additive
            ? (got.data ?? [])
            : (got.data ?? []).filter((k) => k.t < from - 1e-6 || k.t > from + targetDur + 1e-6);
          const next = [...base, ...incoming].sort((a, b) => a.t - b.t || Number(!!a.cut) - Number(!!b.cut));
          await ctx.write("cam", got.version, next);
          return { changed: ["cam"], result: { applied: incoming.length, ids: incoming.map((k) => k.id) } };
        }
        const norm = normalizeLightsDoc(got.data);
        const base = params.additive
          ? norm.keys
          : norm.keys.filter((k) => k.t < from - 1e-6 || k.t > from + targetDur + 1e-6);
        await writeLightsPreservingShape(ctx, got, [...base, ...incoming]);
        return { changed: ["lights"], result: { applied: incoming.length, ids: incoming.map((k) => k.id) } };
      }

      if (kind === "adjust" || kind === "text") {
        const items = Array.isArray(preset.data) ? preset.data : [];
        const incoming = items.map((it) => {
          const copy = structuredClone(it);
          delete copy.offsetFrom;
          delete copy.offsetTo;
          if (kind === "adjust" || copy.id !== undefined) copy.id = randomUUID();
          const f = round6(from + retimeOffset(it.offsetFrom ?? 0, srcDur, targetDur, params.retime));
          const t = round6(from + retimeOffset(it.offsetTo ?? srcDur, srcDur, targetDur, params.retime));
          copy.from = f;
          copy.to = Math.max(round6(f + 0.01), t);
          return copy;
        });
        const doc = structuredClone(got.data);
        const base = params.additive
          ? (doc.items ?? [])
          : (doc.items ?? []).filter((it) => it.to <= from + 1e-6 || it.from >= from + targetDur - 1e-6);
        doc.items = [...base, ...incoming].sort((a, b) => a.from - b.from || a.to - b.to);
        await ctx.write(docName, got.version, doc);
        return { changed: [docName], result: { applied: incoming.length } };
      }

      if (kind === "audio") {
        const doc = structuredClone(got.data);
        if (params.targetId !== undefined || params.targetIndex !== undefined) {
          const beds = doc.beds ?? [];
          const idx =
            params.targetId !== undefined
              ? beds.findIndex((b) => b.id === params.targetId)
              : params.targetIndex;
          if (idx < 0 || !beds[idx]) throw new OpError("Target audio bed not found", "NOT_FOUND");
          const targetBed = beds[idx];
          const srcBed = preset.data?.beds?.[0];
          if (srcBed?.gainKeys) {
            const clipDur = targetBed.to - targetBed.from;
            const srcClipDur = (srcBed.offsetTo ?? srcDur) - (srcBed.offsetFrom ?? 0) || srcDur;
            const mappedKeys = srcBed.gainKeys.map((gk) => ({
              t: round6(retimeOffset(gk.offset ?? gk.t ?? 0, srcClipDur, clipDur, params.retime)),
              gain: gk.gain,
            }));
            const merged = params.additive ? [...(targetBed.gainKeys ?? []), ...mappedKeys] : mappedKeys;
            const byT = new Map();
            for (const mk of merged) byT.set(round6(mk.t).toFixed(6), { t: round6(mk.t), gain: mk.gain });
            targetBed.gainKeys = [...byT.values()].sort((a, b) => a.t - b.t);
            await ctx.write("sound", got.version, doc);
            return { changed: ["sound"], result: { appliedGainKeys: mappedKeys.length } };
          }
        }
        const incomingBeds = (preset.data?.beds ?? []).map((b) => {
          const copy = structuredClone(b);
          delete copy.offsetFrom;
          delete copy.offsetTo;
          if (copy.id !== undefined) copy.id = randomUUID();
          const f = round6(from + retimeOffset(b.offsetFrom ?? 0, srcDur, targetDur, params.retime));
          const t = round6(from + retimeOffset(b.offsetTo ?? srcDur, srcDur, targetDur, params.retime));
          copy.from = f;
          copy.to = Math.max(round6(f + 0.01), t);
          if (Array.isArray(copy.gainKeys)) {
            const clipSrcDur = (b.offsetTo ?? srcDur) - (b.offsetFrom ?? 0) || srcDur;
            const clipDstDur = copy.to - copy.from;
            const byT = new Map();
            for (const gk of copy.gainKeys) {
              const kt = round6(retimeOffset(gk.offset ?? gk.t ?? 0, clipSrcDur, clipDstDur, params.retime));
              byT.set(kt.toFixed(6), { t: kt, gain: gk.gain });
            }
            copy.gainKeys = [...byT.values()].sort((a, b2) => a.t - b2.t);
          }
          return copy;
        });
        const incomingSfx = (preset.data?.sfx ?? []).map((s) => {
          const copy = structuredClone(s);
          delete copy.offset;
          if (copy.id !== undefined) copy.id = randomUUID();
          copy.at = round6(from + retimeOffset(s.offset ?? 0, srcDur, targetDur, params.retime));
          return copy;
        });
        doc.beds = [...(doc.beds ?? []), ...incomingBeds];
        doc.sfx = [...(doc.sfx ?? []), ...incomingSfx];
        await ctx.write("sound", got.version, doc);
        return { changed: ["sound"], result: { beds: incomingBeds.length, sfx: incomingSfx.length } };
      }

      throw new UsageError(`Unsupported preset kind "${kind}"`);
    },
  });

  registry.register({
    id: "presets.delete",
    namespace: "presets",
    summary: "Delete a saved preset file",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      kind: { type: "string", enum: [...PRESET_KINDS], required: true },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const name = sanitizePresetName(params.name);
      const file = join(presetDirOf(ctx.projectDir, params.dir, params.kind), `${name}.json`);
      if (!existsSync(file)) throw new OpError(`Preset "${params.kind}/${name}" not found`, "NOT_FOUND");
      if (!ctx.dryRun) rmSync(file);
      return { changed: [], result: { deleted: true, name, kind: params.kind } };
    },
  });

  const openfilmBlendModes = [
    "source-over",
    "screen",
    "overlay",
    "multiply",
    "lighten",
    "darken",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
  ];
  const openfilmStyleKeys = [
    "asset",
    "track",
    "x",
    "y",
    "size",
    "rotate",
    "opacity",
    "rate",
    "offset",
    "loop",
    "fadeIn",
    "fadeOut",
    "vars",
    "text",
    "elements",
    "blend",
  ];

  registry.register({
    id: "openfilm.list",
    namespace: "openfilm",
    summary: "List 2D/HTML overlay items in openfilm.json",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      asset: { type: "string" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const items = got.data.items ?? [];
      const from =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const to =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
      const filtered = items
        .map((it, index) => ({ index, ...it }))
        .filter((it) => {
          if (it.to <= from + 1e-9 || it.from >= to - 1e-9) return false;
          if (params.track !== undefined && (it.track ?? 0) !== params.track) return false;
          if (params.asset && it.asset !== params.asset) return false;
          if (params.search && !JSON.stringify(it).toLowerCase().includes(params.search.toLowerCase())) {
            return false;
          }
          return true;
        });
      return { result: { count: filtered.length, total: items.length, items: filtered } };
    },
  });

  registry.register({
    id: "openfilm.add",
    namespace: "openfilm",
    summary: "Add an OpenFilm overlay item to openfilm.json",
    effect: "write",
    params: {
      id: { type: "string" },
      asset: { type: "string", required: true },
      from: { type: "time", required: true },
      to: { type: "time", required: true },
      track: { type: "number" },
      x: { type: "number" },
      y: { type: "number" },
      size: { type: "number" },
      rotate: { type: "number" },
      opacity: { type: "number" },
      rate: { type: "number" },
      offset: { type: "number" },
      loop: { type: "boolean" },
      fadeIn: { type: "number" },
      fadeOut: { type: "number" },
      blend: { type: "string", enum: openfilmBlendModes },
      vars: { type: "object" },
      text: { type: "object" },
      elements: { type: "array" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      doc.items ??= [];
      const from = round6(await ctx.resolveTime(params.from, params.clock));
      const to = round6(await ctx.resolveTime(params.to, params.clock));
      if (to <= from) throw new UsageError("openfilm.add requires to > from");
      const item = {
        id: params.id ?? randomUUID(),
        from,
        to,
      };
      for (const k of openfilmStyleKeys) {
        if (params[k] !== undefined) item[k] = structuredClone(params[k]);
      }
      if (isPlainObject(params.extra)) Object.assign(item, structuredClone(params.extra));
      doc.items.push(item);
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("openfilm", got.version, doc);
      return { changed: ["openfilm"], result: { id: item.id, index: doc.items.indexOf(item), item } };
    },
  });

  registry.register({
    id: "openfilm.edit",
    namespace: "openfilm",
    summary: "Edit an OpenFilm overlay item by id, index, or time",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      from: { type: "time" },
      to: { type: "time" },
      asset: { type: "string" },
      track: { type: "number" },
      x: { type: "number" },
      y: { type: "number" },
      size: { type: "number" },
      rotate: { type: "number" },
      opacity: { type: "number" },
      rate: { type: "number" },
      offset: { type: "number" },
      loop: { type: "boolean" },
      fadeIn: { type: "number" },
      fadeOut: { type: "number" },
      blend: { type: "string", enum: openfilmBlendModes },
      vars: { type: "object" },
      text: { type: "object" },
      elements: { type: "array" },
      patch: { type: "object" },
      extra: { type: "object" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findItemIndex(doc.items ?? [], { id: params.id, index: params.index, at });
      const cur = doc.items[idx];
      let updated = { ...cur };
      if (isPlainObject(params.patch)) updated = deepMerge(updated, params.patch);
      for (const k of openfilmStyleKeys) {
        if (params[k] === undefined) continue;
        updated[k] =
          isPlainObject(params[k]) && isPlainObject(updated[k])
            ? deepMerge(updated[k], params[k])
            : structuredClone(params[k]);
      }
      if (params.from !== undefined) updated.from = round6(await ctx.resolveTime(params.from, params.clock));
      if (params.to !== undefined) updated.to = round6(await ctx.resolveTime(params.to, params.clock));
      if (isPlainObject(params.extra)) Object.assign(updated, structuredClone(params.extra));
      updated.id = cur.id;
      doc.items[idx] = updated;
      await ctx.write("openfilm", got.version, doc);
      return { changed: ["openfilm"], result: { id: updated.id, item: updated } };
    },
  });

  registry.register({
    id: "openfilm.move",
    namespace: "openfilm",
    summary: "Move an OpenFilm overlay item to a new start time preserving duration",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      to: { type: "time", required: true },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const idx = findItemIndex(doc.items ?? [], params);
      const cur = doc.items[idx];
      const dur = cur.to - cur.from;
      const nf = round6(await ctx.resolveTime(params.to, params.clock));
      const moved = { ...cur, from: nf, to: round6(nf + dur) };
      doc.items[idx] = moved;
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("openfilm", got.version, doc);
      return { changed: ["openfilm"], result: { id: moved.id, from: nf, to: moved.to, item: moved } };
    },
  });

  registry.register({
    id: "openfilm.remove",
    namespace: "openfilm",
    summary: "Remove OpenFilm overlay item(s) by id, index, or [from, to] range",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      let removed = 0;
      if (params.id !== undefined || params.index !== undefined) {
        const idx = findItemIndex(items, params);
        items.splice(idx, 1);
        removed = 1;
      } else {
        const from =
          params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
        const to =
          params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;
        doc.items = items.filter((it) => {
          const hit =
            it.to > from + 1e-9 &&
            it.from < to - 1e-9 &&
            (params.track === undefined || (it.track ?? 0) === params.track);
          if (hit) removed++;
          return !hit;
        });
      }
      await ctx.write("openfilm", got.version, doc);
      return { changed: removed ? ["openfilm"] : [], result: { removed } };
    },
  });
};
