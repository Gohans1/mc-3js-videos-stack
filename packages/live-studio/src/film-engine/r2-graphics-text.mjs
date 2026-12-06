import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  FONTS,
  PRESET_LOCKED_STYLE_KEYS,
  resolveTextItem,
  TEXT_PRESETS,
} from "film-stage/titles-catalog";
import { graphemes } from "film-stage/titles-text";

import { heardLength } from "../film.mjs";
import { ratioOf } from "../frame.ts";
import { isRead, readFaults, sizeFaults } from "../readable.mjs";
import { atomicWriteSync } from "../safe-fs.mjs";
import { mapTimeline } from "../timing-data.mjs";
import { clockForTimeline } from "../timing-state.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { assertSafeJsonValue, isPlainObject, OpError, stripBom, UsageError } from "./args.mjs";
import { readPackageConfig } from "./registry.mjs";

const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;

const TEXT_STYLE_KEYS = [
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
  "in",
  "out",
  "read",
];

const PIN_EDGES = [
  "left",
  "right",
  "top",
  "bottom",
  "center",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const assertSafeKey = (key, label = "key") => {
  const s = String(key ?? "");
  if (!s || FORBIDDEN_KEYS.has(s)) {
    throw new UsageError(`Forbidden ${label} "${key}"`);
  }
  return s;
};

const sanitizeName = (name, label = "preset name") => {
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

const findSingleIndex = (items, { id, index, at }) => {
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
    const idx = items.findIndex((it) => at >= (it.from ?? 0) - 1e-6 && at < (it.to ?? 0) + 1e-6);
    if (idx >= 0) return idx;
    throw new OpError(`No item found at t=${at}`, "NOT_FOUND");
  }
  throw new UsageError("Specify id, index, or at");
};

const selectTargetIndices = async (items, params, ctx) => {
  const indices = new Set();
  if (Array.isArray(params.ids) && params.ids.length) {
    for (const id of params.ids) {
      const idx = items.findIndex((it) => it.id === id);
      if (idx < 0) throw new OpError(`Item "${id}" not found`, "NOT_FOUND");
      indices.add(idx);
    }
  }
  if (Array.isArray(params.indices) && params.indices.length) {
    for (const idx of params.indices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) {
        throw new OpError(`Index ${idx} out of bounds`, "NOT_FOUND");
      }
      indices.add(idx);
    }
  }
  if (params.id !== undefined || params.index !== undefined) {
    indices.add(findSingleIndex(items, { id: params.id, index: params.index }));
  }
  if (!indices.size && (params.from !== undefined || params.to !== undefined || params.track !== undefined)) {
    const from =
      params.from !== undefined
        ? await ctx.resolveTime(params.from, params.clock ?? "scene")
        : -Infinity;
    const to =
      params.to !== undefined
        ? await ctx.resolveTime(params.to, params.clock ?? "scene")
        : Infinity;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if ((it.to ?? 0) <= from + 1e-9 || (it.from ?? 0) >= to - 1e-9) continue;
      if (params.track !== undefined && (it.track ?? 0) !== params.track) continue;
      indices.add(i);
    }
  }
  if (!indices.size) {
    throw new OpError("No matching items selected", "NOT_FOUND");
  }
  return [...indices].sort((a, b) => a - b);
};

const textPresetsPath = (projectDir, dirOverride) => {
  if (dirOverride) {
    const safeDir = assertInsideDir(projectDir, dirOverride, "Text presets directory");
    return join(safeDir, "text-presets.json");
  }
  return assertInsideDir(projectDir, ".studio/text-presets.json", "Text presets file");
};

const readTextPresetStore = (filePath) => {
  if (!existsSync(filePath)) return { presets: {} };
  const raw = JSON.parse(stripBom(readFileSync(filePath, "utf8")));
  assertSafeJsonValue(raw, 0, "text-presets.json");
  const presets = isPlainObject(raw?.presets) ? raw.presets : {};
  return { presets };
};

const writeTextPresetStore = (filePath, store, dryRun) => {
  if (dryRun) return;
  mkdirSync(dirname(filePath), { recursive: true });
  atomicWriteSync(filePath, JSON.stringify(store, null, 2) + "\n");
};

const resolveTextPresetStyle = (name, projectDir, dirOverride) => {
  const filePath = textPresetsPath(projectDir, dirOverride);
  const store = readTextPresetStore(filePath);
  if (Object.hasOwn(store.presets, name)) {
    return { source: "project", style: structuredClone(store.presets[name].style ?? store.presets[name]) };
  }
  const builtin = TEXT_PRESETS.find((p) => p.id === name);
  if (builtin) {
    return { source: "builtin", style: structuredClone(builtin.style) };
  }
  return null;
};

const extractStyleFields = (obj) => {
  const out = {};
  for (const k of TEXT_STYLE_KEYS) {
    if (obj[k] !== undefined) out[k] = structuredClone(obj[k]);
  }
  return out;
};

const findMatchRanges = (text, match, { caseSensitive = true, occurrence, all = false } = {}) => {
  if (!match) throw new UsageError("match must be a non-empty string");
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? match : match.toLowerCase();
  const ranges = [];
  let pos = 0;
  while (pos <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, pos);
    if (idx < 0) break;
    ranges.push([idx, idx + needle.length]);
    pos = idx + needle.length;
  }
  if (!ranges.length) {
    throw new OpError(`Substring "${match}" not found in text`, "NOT_FOUND");
  }
  if (all) return ranges;
  if (occurrence !== undefined) {
    if (!Number.isInteger(occurrence) || occurrence < 0 || occurrence >= ranges.length) {
      throw new OpError(`Occurrence ${occurrence} out of bounds (${ranges.length} found)`, "NOT_FOUND");
    }
    return [ranges[occurrence]];
  }
  return [ranges[0]];
};

const subtractRangeFromRuns = (runs, delStart, delEnd) => {
  const next = [];
  for (const r of runs) {
    if (r.end <= delStart || r.start >= delEnd) {
      next.push(r);
      continue;
    }
    if (r.start < delStart) {
      next.push({ ...structuredClone(r), end: delStart });
    }
    if (r.end > delEnd) {
      next.push({ ...structuredClone(r), start: delEnd });
    }
  }
  return next;
};

const resolvePinCoords = (edge, offset) => {
  const [dx, dy] = Array.isArray(offset)
    ? offset
    : typeof offset === "number"
      ? [offset, offset]
      : [0, 0];
  let x = 0.5;
  let y = 0.5;
  if (edge.includes("left")) x = 0 + dx;
  else if (edge.includes("right")) x = 1 - dx;
  if (edge.includes("top")) y = 0 + dy;
  else if (edge.includes("bottom")) y = 1 - dy;
  if (edge === "center") {
    x = 0.5 + dx;
    y = 0.5 + dy;
  }
  return [round6(x), round6(y)];
};

export const registerR2GraphicsTextCommands = (registry) => {
  registry.register({
    id: "text.charStyle",
    namespace: "text",
    summary: "Apply or clear per-character/word style runs[] on a text item",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      start: { type: "number" },
      end: { type: "number" },
      match: { type: "string" },
      occurrence: { type: "number" },
      all: { type: "boolean", default: false },
      caseSensitive: { type: "boolean", default: true },
      color: { type: "string" },
      weight: { type: "number" },
      bold: { type: "boolean" },
      italic: { type: "boolean" },
      size: { type: "number" },
      clear: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const item = { ...items[idx] };
      const text = String(item.text ?? "");

      if (
        params.clear &&
        params.start === undefined &&
        params.end === undefined &&
        params.match === undefined
      ) {
        delete item.runs;
        doc.items[idx] = item;
        await ctx.write("text", got.version, doc);
        return { changed: ["text"], result: { index: idx, runs: [], item } };
      }

      let ranges = [];
      if (params.match !== undefined) {
        ranges = findMatchRanges(text, params.match, {
          caseSensitive: params.caseSensitive,
          occurrence: params.occurrence,
          all: params.all,
        });
      } else if (params.start !== undefined || params.end !== undefined) {
        if (!Number.isInteger(params.start) || !Number.isInteger(params.end)) {
          throw new UsageError("start and end must be integers");
        }
        if (params.start < 0 || params.end <= params.start || params.end > text.length) {
          throw new UsageError(
            `Range [${params.start}, ${params.end}) out of bounds for text length ${text.length}`,
          );
        }
        ranges = [[params.start, params.end]];
      } else {
        throw new UsageError("Specify match or start+end");
      }

      let runs = Array.isArray(item.runs) ? structuredClone(item.runs) : [];
      if (params.clear) {
        for (const [s, e] of ranges) {
          runs = subtractRangeFromRuns(runs, s, e);
        }
      } else {
        const stylePatch = {};
        if (params.color !== undefined) stylePatch.color = params.color;
        if (params.weight !== undefined) stylePatch.weight = params.weight;
        if (params.bold !== undefined) stylePatch.bold = params.bold;
        if (params.italic !== undefined) stylePatch.italic = params.italic;
        if (params.size !== undefined) stylePatch.size = params.size;
        if (!Object.keys(stylePatch).length) {
          throw new UsageError("Specify at least one style field (color, weight, bold, italic, size) or clear=true");
        }
        for (const [s, e] of ranges) {
          runs.push({ start: s, end: e, ...stylePatch });
        }
      }

      if (runs.length) item.runs = runs;
      else delete item.runs;
      doc.items[idx] = item;
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { index: idx, runs: item.runs ?? [], item } };
    },
  });

  registry.register({
    id: "text.preset.list",
    namespace: "text",
    summary: "List built-in and project-saved caption/title style presets (.studio/text-presets.json)",
    effect: "read",
    params: {
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const filePath = textPresetsPath(ctx.projectDir, params.dir);
      const store = readTextPresetStore(filePath);
      const custom = Object.entries(store.presets).map(([name, entry]) => ({
        name,
        source: "project",
        updatedAt: entry.updatedAt ?? null,
        style: entry.style ?? entry,
      }));
      const builtins = TEXT_PRESETS.map((p) => ({
        name: p.id,
        title: p.title,
        tip: p.tip,
        source: "builtin",
        style: p.style,
      }));
      const presets = [...custom, ...builtins];
      return { result: { count: presets.length, custom, builtins, presets, file: filePath } };
    },
  });

  registry.register({
    id: "text.preset.save",
    namespace: "text",
    summary: "Save a named caption style preset to .studio/text-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      style: { type: "object" },
      dir: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const name = sanitizeName(params.name, "text preset name");
      let style;
      if (isPlainObject(params.style)) {
        assertSafeJsonValue(params.style, 0, "style");
        style = structuredClone(params.style);
      } else {
        const got = await ctx.readOrDefault("text");
        const items = got.data.items ?? [];
        const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
        const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
        style = extractStyleFields(items[idx]);
      }
      const filePath = textPresetsPath(ctx.projectDir, params.dir);
      const store = readTextPresetStore(filePath);
      const entry = {
        name,
        updatedAt: new Date().toISOString(),
        style,
      };
      store.presets[name] = entry;
      writeTextPresetStore(filePath, store, ctx.dryRun);
      return { changed: [], result: { name, file: filePath, preset: entry } };
    },
  });

  registry.register({
    id: "text.preset.apply",
    namespace: "text",
    summary: "Apply a saved or built-in text style preset to target text items or defaults",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      applyToDefaults: { type: "boolean", default: false },
      dir: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const name = sanitizeName(params.name, "text preset name");
      const found = resolveTextPresetStyle(name, ctx.projectDir, params.dir);
      if (!found) throw new OpError(`Text preset "${name}" not found`, "NOT_FOUND");
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      doc.items ??= [];

      if (params.applyToDefaults) {
        if (found.source === "builtin") {
          doc.preset = name;
          if (doc.defaults) {
            for (const k of PRESET_LOCKED_STYLE_KEYS) delete doc.defaults[k];
          }
        } else {
          doc.defaults = { ...doc.defaults, ...structuredClone(found.style) };
        }
        await ctx.write("text", got.version, doc);
        return { changed: ["text"], result: { name, source: found.source, defaults: doc.defaults } };
      }

      const targets = await selectTargetIndices(doc.items, params, ctx);
      for (const idx of targets) {
        const cur = doc.items[idx];
        if (found.source === "builtin") {
          const next = { ...cur, preset: name };
          for (const k of PRESET_LOCKED_STYLE_KEYS) delete next[k];
          doc.items[idx] = next;
        } else {
          const styleCopy = structuredClone(found.style);
          const hasLocked = PRESET_LOCKED_STYLE_KEYS.some((k) => styleCopy[k] !== undefined);
          doc.items[idx] = {
            ...cur,
            ...styleCopy,
            ...(hasLocked && styleCopy.preset === undefined ? { preset: null } : {}),
          };
        }
      }
      await ctx.write("text", got.version, doc);
      return {
        changed: ["text"],
        result: { name, source: found.source, updated: targets.length, indices: targets },
      };
    },
  });

  registry.register({
    id: "text.preset.delete",
    namespace: "text",
    summary: "Delete a custom text style preset from .studio/text-presets.json",
    effect: "write",
    params: {
      name: { type: "string", required: true },
      dir: { type: "string" },
    },
    async run(params, ctx) {
      const name = sanitizeName(params.name, "text preset name");
      const filePath = textPresetsPath(ctx.projectDir, params.dir);
      const store = readTextPresetStore(filePath);
      if (!Object.hasOwn(store.presets, name)) {
        throw new OpError(`Custom text preset "${name}" not found`, "NOT_FOUND");
      }
      delete store.presets[name];
      writeTextPresetStore(filePath, store, ctx.dryRun);
      return { changed: [], result: { deleted: true, name, file: filePath } };
    },
  });

  registry.register({
    id: "text.style.paste",
    namespace: "text",
    summary: "Paste style properties from a source text item or named preset onto target items",
    effect: "write",
    params: {
      fromId: { type: "string" },
      fromIndex: { type: "number" },
      preset: { type: "string" },
      toIds: { type: "array" },
      toIndices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      includeRuns: { type: "boolean", default: false },
      dir: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      let style = null;
      let runs = null;

      let presetSource = null;
      let presetName = null;
      if (params.preset !== undefined) {
        const name = sanitizeName(params.preset, "text preset name");
        const found = resolveTextPresetStyle(name, ctx.projectDir, params.dir);
        if (!found) throw new OpError(`Text preset "${name}" not found`, "NOT_FOUND");
        style = found.style;
        presetSource = found.source;
        presetName = name;
      } else if (params.fromId !== undefined || params.fromIndex !== undefined) {
        const srcIdx = findSingleIndex(items, { id: params.fromId, index: params.fromIndex });
        style = extractStyleFields(items[srcIdx]);
        if (params.includeRuns && Array.isArray(items[srcIdx].runs)) {
          runs = structuredClone(items[srcIdx].runs);
        }
      } else {
        throw new UsageError("Specify fromId, fromIndex, or preset");
      }

      const targets = await selectTargetIndices(
        items,
        {
          ids: params.toIds,
          indices: params.toIndices,
          from: params.from,
          to: params.to,
          track: params.track,
          clock: params.clock,
        },
        ctx,
      );
      for (const ti of targets) {
        if (presetSource === "builtin" && presetName) {
          const next = {
            ...items[ti],
            preset: presetName,
            ...(runs ? { runs: structuredClone(runs) } : {}),
          };
          for (const k of PRESET_LOCKED_STYLE_KEYS) delete next[k];
          items[ti] = next;
        } else {
          const styleCopy = structuredClone(style);
          const hasLocked = PRESET_LOCKED_STYLE_KEYS.some((k) => styleCopy[k] !== undefined);
          items[ti] = {
            ...items[ti],
            ...styleCopy,
            ...(hasLocked && styleCopy.preset === undefined ? { preset: null } : {}),
            ...(runs ? { runs: structuredClone(runs) } : {}),
          };
        }
      }
      await ctx.write("text", got.version, doc);
      return { changed: ["text"], result: { updated: targets.length, indices: targets } };
    },
  });

  registry.register({
    id: "text.trim",
    namespace: "text",
    summary: "Trim a text item edge with optional neighbor clamping on the same track",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      edge: { type: "string", enum: ["in", "out", "both"], default: "out" },
      from: { type: "time" },
      to: { type: "time" },
      delta: { type: "number" },
      clampToNeighbors: { type: "boolean", default: true },
      minDur: { type: "number", default: 0.05 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const cur = items[idx];
      const track = cur.track ?? 0;

      let prevTo = 0;
      let nextFrom = Infinity;
      for (let i = 0; i < items.length; i++) {
        if (i === idx || (items[i].track ?? 0) !== track) continue;
        const o = items[i];
        if (o.to <= cur.from + 1e-6 && o.to > prevTo) prevTo = o.to;
        if (o.from >= cur.to - 1e-6 && o.from < nextFrom) nextFrom = o.from;
      }

      let newFrom = cur.from;
      let newTo = cur.to;
      if (params.edge === "in" || params.edge === "both") {
        if (params.from !== undefined) newFrom = await ctx.resolveTime(params.from, params.clock);
        else if (params.delta !== undefined) newFrom = cur.from + params.delta;
        else if (params.edge === "in" && params.to !== undefined) {
          newFrom = await ctx.resolveTime(params.to, params.clock);
        }
      }
      if (params.edge === "out" || params.edge === "both") {
        if (params.to !== undefined) newTo = await ctx.resolveTime(params.to, params.clock);
        else if (params.delta !== undefined) newTo = cur.to + params.delta;
      }

      let clamped = false;
      if (params.clampToNeighbors) {
        if (newFrom < prevTo) {
          newFrom = prevTo;
          clamped = true;
        }
        if (newTo > nextFrom) {
          newTo = nextFrom;
          clamped = true;
        }
      }
      newFrom = round6(Math.max(0, newFrom));
      newTo = round6(newTo);
      if (newTo - newFrom < params.minDur - 1e-9) {
        throw new OpError(
          `Trimmed duration ${(newTo - newFrom).toFixed(4)}s is below minDur ${params.minDur}s`,
          "RANGE_ERROR",
        );
      }
      const updated = { ...cur, from: newFrom, to: newTo };
      doc.items[idx] = updated;
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return {
        changed: ["text"],
        result: { from: newFrom, to: newTo, clamped, item: updated },
      };
    },
  });

  registry.register({
    id: "text.duplicate",
    namespace: "text",
    summary: "Duplicate a text item with a fresh UUID and preserved styles/runs",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      to: { type: "time" },
      offset: { type: "number" },
      track: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const src = items[idx];
      const dur = src.to - src.from;
      const targetTrack = params.track ?? src.track;

      let nf;
      if (params.to !== undefined) {
        nf = round6(await ctx.resolveTime(params.to, params.clock));
      } else if (params.offset !== undefined) {
        nf = round6(src.from + params.offset);
      } else if (targetTrack !== undefined && targetTrack !== (src.track ?? 0)) {
        nf = src.from;
      } else {
        nf = src.to;
      }
      if (nf < 0) throw new OpError("Duplicated item cannot start before 0", "NEGATIVE_TIME");

      const copy = {
        ...structuredClone(src),
        id: randomUUID(),
        from: nf,
        to: round6(nf + dur),
        ...(targetTrack !== undefined ? { track: targetTrack } : {}),
      };
      doc.items.push(copy);
      doc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("text", got.version, doc);
      return {
        changed: ["text"],
        result: { id: copy.id, index: doc.items.indexOf(copy), item: copy },
      };
    },
  });

  registry.register({
    id: "text.align",
    namespace: "text",
    summary: "Align text items within the frame or selection bounding box",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      mode: { type: "string", enum: ["frame", "selection"], default: "frame" },
      h: { type: "string", enum: ["left", "center", "right"] },
      v: { type: "string", enum: ["top", "middle", "bottom"] },
      margin: { type: "number", default: 0.05 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!params.h && !params.v) {
        throw new UsageError("Specify h (left|center|right) and/or v (top|middle|bottom)");
      }
      const got = await ctx.readOrDefault("text");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const targets = await selectTargetIndices(items, params, ctx);

      if (params.mode === "selection") {
        const xs = targets.map((i) => items[i].x ?? 0.5);
        const ys = targets.map((i) => items[i].y ?? 0.5);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const targetX =
          params.h === "left" ? minX : params.h === "right" ? maxX : (minX + maxX) / 2;
        const targetY =
          params.v === "top" ? minY : params.v === "bottom" ? maxY : (minY + maxY) / 2;
        for (const i of targets) {
          if (params.h) items[i].x = round6(targetX);
          if (params.v) items[i].y = round6(targetY);
        }
      } else {
        const m = Math.max(0, Math.min(0.45, params.margin));
        for (const i of targets) {
          if (params.h) {
            items[i].x = params.h === "left" ? m : params.h === "right" ? round6(1 - m) : 0.5;
            items[i].align = params.h;
          }
          if (params.v) {
            items[i].y = params.v === "top" ? m : params.v === "bottom" ? round6(1 - m) : 0.5;
          }
        }
      }

      await ctx.write("text", got.version, doc);
      return {
        changed: ["text"],
        result: { mode: params.mode, updated: targets.length, indices: targets },
      };
    },
  });

  registry.register({
    id: "text.audit",
    namespace: "text",
    summary: "Audit text.json for CPS/min-size, same-track overlaps, line-wrap overflow, safeArea clipping, and fonts",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      maxLines: { type: "number", default: 2 },
      maxCharsPerLine: { type: "number", default: 32 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("text");
      const textDoc = got.data ?? { items: [] };
      const conf = readPackageConfig(ctx.projectDir);
      const ratio = ratioOf({ "live-studio": conf });
      const fromFilter =
        params.from !== undefined ? await ctx.resolveTime(params.from, params.clock) : -Infinity;
      const toFilter =
        params.to !== undefined ? await ctx.resolveTime(params.to, params.clock) : Infinity;

      const ends = heardLength(ctx.projectDir, conf);
      const textClock = ends ? clockForTimeline("text") : null;
      const textEnd = textClock ? Math.min(ends.layers, textClock.duration) : Infinity;

      const resolvedItems = (textDoc.items ?? []).map((raw) => resolveTextItem(raw, textDoc));
      const heard = textClock ? mapTimeline("text", { ...textDoc, items: resolvedItems }, textClock, false, null, {}) : null;

      const builtinFonts = new Set(FONTS.map((f) => f.id));
      const scenePath = join(ctx.projectDir, "src/scene.ts");
      const sceneSrc = existsSync(scenePath) ? readFileSync(scenePath, "utf8") : "";
      const hasCustomFonts = /\bfonts\s*:/.test(sceneSrc);

      const usedFonts = new Set();
      const missingFonts = new Set();
      const faults = [];
      const wrapOverflows = [];
      const safeAreaClips = [];
      const placed = [];

      resolvedItems.forEach((it, index) => {
        if ((it.to ?? 0) <= fromFilter + 1e-9 || (it.from ?? 0) >= toFilter - 1e-9) return;
        if (params.track !== undefined && (it.track ?? 0) !== params.track) return;
        const fontId = it.font ?? "sans";
        usedFonts.add(fontId);
        if (!builtinFonts.has(fontId) && !hasCustomFonts) {
          missingFonts.add(fontId);
        }

        if (!isRead(it, textDoc.tracks)) return;

        const h = heard?.items?.[index];
        const msgs = h ? readFaults(it, h, ratio, textEnd, textClock) : sizeFaults(it, ratio);
        for (const msg of msgs) {
          faults.push({ index, id: it.id ?? null, text: it.text ?? "", message: msg });
        }

        const lines = String(it.text ?? "").split("\n");
        const longLines = lines
          .map((l, li) => ({ line: li + 1, chars: graphemes(l).length }))
          .filter((x) => x.chars > params.maxCharsPerLine);
        if (lines.length > params.maxLines || longLines.length) {
          wrapOverflows.push({
            index,
            id: it.id ?? null,
            lineCount: lines.length,
            maxLines: params.maxLines,
            longLines,
          });
        }

        if (it.safeArea && it.safeArea !== false) {
          const sa = isPlainObject(it.safeArea)
            ? it.safeArea
            : { left: 0.05, right: 0.05, top: 0.05, bottom: 0.05 };
          const x = it.x ?? 0.5;
          const y = it.y ?? 0.5;
          const minX = sa.left ?? 0;
          const maxX = 1 - (sa.right ?? 0);
          const minY = sa.top ?? 0;
          const maxY = 1 - (sa.bottom ?? 0);
          const issues = [];
          if (x < minX - 1e-6) issues.push(`x=${x} < safeArea.left=${minX}`);
          if (x > maxX + 1e-6) issues.push(`x=${x} > 1-safeArea.right=${round6(maxX)}`);
          if (y < minY - 1e-6) issues.push(`y=${y} < safeArea.top=${minY}`);
          if (y > maxY + 1e-6) issues.push(`y=${y} > 1-safeArea.bottom=${round6(maxY)}`);
          if (issues.length) {
            safeAreaClips.push({ index, id: it.id ?? null, x, y, issues });
          }
        }

        placed.push({
          index,
          id: it.id ?? null,
          track: it.track ?? 0,
          from: it.from,
          to: it.to,
          text: it.text ?? "",
        });
      });

      const overlaps = [];
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i];
          const b = placed[j];
          if (a.track !== b.track) continue;
          const ov = Math.min(a.to, b.to) - Math.max(a.from, b.from);
          if (ov > 1e-4) {
            overlaps.push({
              track: a.track,
              aIndex: a.index,
              bIndex: b.index,
              overlapSec: round6(ov),
            });
          }
        }
      }

      const ok =
        faults.length === 0 &&
        overlaps.length === 0 &&
        wrapOverflows.length === 0 &&
        safeAreaClips.length === 0 &&
        missingFonts.size === 0;

      return {
        result: {
          ok,
          ratio,
          summary: {
            checked: placed.length,
            faultsCount: faults.length,
            overlapsCount: overlaps.length,
            wrapOverflowCount: wrapOverflows.length,
            safeAreaCount: safeAreaClips.length,
            missingFontsCount: missingFonts.size,
          },
          faults,
          overlaps,
          wrapOverflows,
          safeAreaClips,
          fonts: {
            used: [...usedFonts],
            missing: [...missingFonts],
          },
        },
      };
    },
  });

  registry.register({
    id: "text.upgradeToOverlay",
    namespace: "text",
    summary: "Promote a text.json caption item into an openfilm.json overlay card at exact [from, to)",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      asset: { type: "string", required: true },
      hideSource: { type: "boolean", default: true },
      track: { type: "number", default: 0 },
      x: { type: "number" },
      y: { type: "number" },
      size: { type: "number" },
      vars: { type: "object" },
      textKey: { type: "string", default: ".t" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const textKey = assertSafeKey(params.textKey, "textKey");
      if (isPlainObject(params.vars)) {
        assertSafeJsonValue(params.vars, 0, "vars");
      }
      const textGot = await ctx.readOrDefault("text");
      const textDoc = structuredClone(textGot.data);
      const items = textDoc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const rawSrc = items[idx];
      const resolved = resolveTextItem(rawSrc, textDoc);

      const openGot = await ctx.readOrDefault("openfilm");
      const openDoc = structuredClone(openGot.data);
      openDoc.items ??= [];

      const vars = {
        ...(typeof resolved.color === "string" ? { "--ink": resolved.color } : {}),
        ...(isPlainObject(params.vars) ? structuredClone(params.vars) : {}),
      };
      const overlay = {
        id: randomUUID(),
        asset: params.asset,
        from: rawSrc.from,
        to: rawSrc.to,
        track: params.track,
        x: params.x ?? resolved.x ?? 0.5,
        y: params.y ?? resolved.y ?? 0.5,
        ...(params.size !== undefined ? { size: params.size } : {}),
        ...(resolved.opacity !== undefined ? { opacity: resolved.opacity } : {}),
        ...(Object.keys(vars).length ? { vars } : {}),
        text: { [textKey]: rawSrc.text ?? "" },
        meta: { upgradedFromText: rawSrc.id ?? idx },
      };

      openDoc.items.push(overlay);
      openDoc.items.sort((a, b) => a.from - b.from || a.to - b.to);
      await ctx.write("openfilm", openGot.version, openDoc);

      const changed = ["openfilm"];
      if (params.hideSource) {
        items[idx] = { ...rawSrc, hidden: true, read: false };
        await ctx.write("text", textGot.version, textDoc);
        changed.push("text");
      }

      return { changed, result: { overlayId: overlay.id, overlay, sourceHidden: params.hideSource } };
    },
  });

  registry.register({
    id: "openfilm.align",
    namespace: "openfilm",
    summary: "Align openfilm overlay items within the frame or selection bounding box",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      mode: { type: "string", enum: ["frame", "selection"], default: "frame" },
      h: { type: "string", enum: ["left", "center", "right"] },
      v: { type: "string", enum: ["top", "middle", "bottom"] },
      margin: { type: "number", default: 0.05 },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      if (!params.h && !params.v) {
        throw new UsageError("Specify h (left|center|right) and/or v (top|middle|bottom)");
      }
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const targets = await selectTargetIndices(items, params, ctx);

      if (params.mode === "selection") {
        const xs = targets.map((i) => items[i].x ?? 0.5);
        const ys = targets.map((i) => items[i].y ?? 0.5);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const targetX =
          params.h === "left" ? minX : params.h === "right" ? maxX : (minX + maxX) / 2;
        const targetY =
          params.v === "top" ? minY : params.v === "bottom" ? maxY : (minY + maxY) / 2;
        for (const i of targets) {
          if (params.h) items[i].x = round6(targetX);
          if (params.v) items[i].y = round6(targetY);
        }
      } else {
        const m = Math.max(0, Math.min(0.45, params.margin));
        for (const i of targets) {
          if (params.h) {
            items[i].x = params.h === "left" ? m : params.h === "right" ? round6(1 - m) : 0.5;
          }
          if (params.v) {
            items[i].y = params.v === "top" ? m : params.v === "bottom" ? round6(1 - m) : 0.5;
          }
        }
      }

      await ctx.write("openfilm", got.version, doc);
      return {
        changed: ["openfilm"],
        result: { mode: params.mode, updated: targets.length, indices: targets },
      };
    },
  });

  registry.register({
    id: "openfilm.distribute",
    namespace: "openfilm",
    summary: "Evenly distribute openfilm overlay items horizontally or vertically",
    effect: "write",
    params: {
      ids: { type: "array" },
      indices: { type: "array" },
      from: { type: "time" },
      to: { type: "time" },
      track: { type: "number" },
      axis: { type: "string", enum: ["horizontal", "vertical"], required: true },
      spacing: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const targets = await selectTargetIndices(items, params, ctx);
      const minNeeded = params.spacing !== undefined ? 2 : 3;
      if (targets.length < minNeeded) {
        throw new UsageError(
          `openfilm.distribute requires at least ${minNeeded} items (got ${targets.length})`,
        );
      }

      const coordKey = params.axis === "horizontal" ? "x" : "y";
      const ordered = [...targets].sort((a, b) => (items[a][coordKey] ?? 0.5) - (items[b][coordKey] ?? 0.5));
      const firstVal = items[ordered[0]][coordKey] ?? 0.5;
      const lastVal = items[ordered.at(-1)][coordKey] ?? 0.5;
      const step =
        params.spacing !== undefined
          ? params.spacing
          : (lastVal - firstVal) / (ordered.length - 1);

      for (let k = 0; k < ordered.length; k++) {
        items[ordered[k]][coordKey] = round6(firstVal + step * k);
      }
      await ctx.write("openfilm", got.version, doc);
      return {
        changed: ["openfilm"],
        result: { axis: params.axis, updated: ordered.length, step: round6(step), indices: ordered },
      };
    },
  });

  registry.register({
    id: "openfilm.zOrder",
    namespace: "openfilm",
    summary: "Reorder openfilm overlay z-order (front|back|forward|backward|setTrack)",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      action: {
        type: "string",
        enum: ["front", "back", "forward", "backward", "setTrack"],
        required: true,
      },
      track: { type: "number" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const target = items[idx];
      const tracks = items.map((it) => it.track ?? 0);
      const maxT = Math.max(0, ...tracks);
      const minT = Math.min(...tracks);

      if (params.action === "setTrack") {
        if (!Number.isInteger(params.track) || params.track < 0) {
          throw new UsageError("setTrack requires a non-negative integer track");
        }
        target.track = params.track;
      } else if (params.action === "front") {
        target.track = (target.track ?? 0) === maxT && tracks.filter((t) => t === maxT).length === 1
          ? maxT
          : maxT + 1;
      } else if (params.action === "back") {
        if (minT > 0) {
          target.track = minT - 1;
        } else {
          for (let i = 0; i < items.length; i++) {
            if (i !== idx) items[i].track = (items[i].track ?? 0) + 1;
          }
          target.track = 0;
        }
      } else if (params.action === "forward") {
        target.track = (target.track ?? 0) + 1;
      } else if (params.action === "backward") {
        const cur = target.track ?? 0;
        if (cur > 0) {
          target.track = cur - 1;
        } else {
          for (let i = 0; i < items.length; i++) {
            if (i !== idx) items[i].track = (items[i].track ?? 0) + 1;
          }
          target.track = 0;
        }
      }

      await ctx.write("openfilm", got.version, doc);
      return {
        changed: ["openfilm"],
        result: { id: target.id, action: params.action, track: target.track, item: target },
      };
    },
  });

  registry.register({
    id: "openfilm.responsiveTime",
    namespace: "openfilm",
    summary: "Set protected intro/outro responsiveTime durations on an openfilm overlay item",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      intro: { type: "number" },
      outro: { type: "number" },
      clear: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const item = { ...items[idx] };

      if (params.clear) {
        delete item.responsiveTime;
        doc.items[idx] = item;
        await ctx.write("openfilm", got.version, doc);
        return { changed: ["openfilm"], result: { id: item.id, responsiveTime: null, item } };
      }

      const intro = params.intro ?? item.responsiveTime?.intro ?? 0;
      const outro = params.outro ?? item.responsiveTime?.outro ?? 0;
      if (intro < 0 || outro < 0) {
        throw new UsageError("intro and outro must be >= 0");
      }
      const dur = item.to - item.from;
      if (intro + outro > dur + 1e-6) {
        throw new OpError(
          `intro (${intro}s) + outro (${outro}s) exceeds item duration (${dur.toFixed(3)}s)`,
          "RANGE_ERROR",
        );
      }

      item.responsiveTime = { intro: round6(intro), outro: round6(outro) };
      doc.items[idx] = item;
      await ctx.write("openfilm", got.version, doc);
      return {
        changed: ["openfilm"],
        result: { id: item.id, responsiveTime: item.responsiveTime, item },
      };
    },
  });

  registry.register({
    id: "openfilm.pin",
    namespace: "openfilm",
    summary: "Pin an openfilm overlay item to a frame or target edge with optional offset",
    effect: "write",
    params: {
      id: { type: "string" },
      index: { type: "number" },
      at: { type: "time" },
      edge: { type: "string", enum: PIN_EDGES },
      target: { type: "string", default: "frame" },
      offset: { type: ["number", "array"], default: 0 },
      applyPosition: { type: "boolean", default: false },
      clear: { type: "boolean", default: false },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const got = await ctx.readOrDefault("openfilm");
      const doc = structuredClone(got.data);
      const items = doc.items ?? [];
      const at = params.at !== undefined ? await ctx.resolveTime(params.at, params.clock) : undefined;
      const idx = findSingleIndex(items, { id: params.id, index: params.index, at });
      const item = { ...items[idx] };

      if (params.clear) {
        delete item.pin;
        doc.items[idx] = item;
        await ctx.write("openfilm", got.version, doc);
        return { changed: ["openfilm"], result: { id: item.id, pin: null, item } };
      }

      if (!params.edge) {
        throw new UsageError("edge is required unless clear=true");
      }
      if (Array.isArray(params.offset)) {
        if (
          params.offset.length !== 2 ||
          !params.offset.every((n) => typeof n === "number" && Number.isFinite(n))
        ) {
          throw new UsageError("offset array must be [dx, dy] finite numbers");
        }
      }

      item.pin = {
        edge: params.edge,
        target: params.target,
        offset: structuredClone(params.offset),
      };
      if (params.applyPosition && params.target === "frame") {
        const [x, y] = resolvePinCoords(params.edge, params.offset);
        item.x = x;
        item.y = y;
      }

      doc.items[idx] = item;
      await ctx.write("openfilm", got.version, doc);
      return { changed: ["openfilm"], result: { id: item.id, pin: item.pin, item } };
    },
  });
};
