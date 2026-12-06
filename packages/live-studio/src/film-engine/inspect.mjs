import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { compileCameraClock } from "../camera-clock.mjs";
import { checkFiles, problems as schemaProblems } from "../contract.ts";
import { contractFiles } from "../film.mjs";
import { compileLayerTiming } from "../layer-timing.mjs";
import { LINKAGE_KINDS } from "../linkage.mjs";
import { renderCost } from "../render-cost.mjs";
import {
  atomicWriteJsonSync,
  computeProjectRevision,
  isProcessAlive,
} from "../safe-fs.mjs";
import { openSound } from "../sound.mjs";
import { detectStudio } from "../timeline-client.mjs";
import { compileTiming, frameAt, segmentAt } from "../timing.mjs";
import { velocityAt } from "../velocity.mjs";
import { assertInsideDir } from "../voice-map.mjs";
import { warp } from "../warp.mjs";
import { isPlainObject, OpError, parseTimeValue, stripBom, UsageError } from "./args.mjs";
import {
  BUILTIN_DOC_NAMES,
  computeSimpleDiff,
  readEditConfig,
  readPackageConfig,
  resolveDocName,
  schemaForDoc,
} from "./registry.mjs";
import { findGapsInSpans, resolveLanes, round6 } from "./timing-algebra.mjs";

const resolveFilterWindow = async (params, ctx) => {
  const shotsRes = await ctx.read("shots").catch(() => null);
  const shots = Array.isArray(shotsRes?.data) ? shotsRes.data : [];
  let from = params.from !== undefined ? await ctx.resolveTime(params.from, params.clock ?? "scene") : undefined;
  let to = params.to !== undefined ? await ctx.resolveTime(params.to, params.clock ?? "scene") : undefined;
  let shotInfo = null;
  if (params.shot !== undefined) {
    const idx =
      typeof params.shot === "number"
        ? params.shot
        : shots.findIndex(
            (s, i) =>
              String(i) === String(params.shot) ||
              s.id === params.shot ||
              s.name?.toLowerCase() === String(params.shot).toLowerCase(),
          );
    const shot = shots[idx];
    if (!shot) {
      throw new OpError(`Shot ${JSON.stringify(params.shot)} not found`, "NOT_FOUND");
    }
    const next = shots[idx + 1];
    const shotFrom = shot.t;
    const shotTo = next ? next.t : Infinity;
    from = from !== undefined ? Math.max(from, shotFrom) : shotFrom;
    to = to !== undefined ? Math.min(to, shotTo) : shotTo;
    shotInfo = { index: idx, id: shot.id ?? null, name: shot.name ?? null, from: shotFrom, to: next?.t ?? null };
  }
  return { from, to, shotInfo };
};

const matchesText = (obj, search) => {
  if (!search) return true;
  const q = String(search).toLowerCase();
  return JSON.stringify(obj).toLowerCase().includes(q);
};

const inPointRange = (t, from, to) => {
  if (from !== undefined && t < from - 1e-9) return false;
  if (to !== undefined && t > to + 1e-9) return false;
  return true;
};

const inSpanRange = (itemFrom, itemTo, from, to) => {
  if (from !== undefined && itemTo <= from + 1e-9) return false;
  if (to !== undefined && itemFrom >= to - 1e-9) return false;
  return true;
};

const filterTimedTree = (value, { from, to, id, search }) => {
  if (Array.isArray(value)) {
    if (value.every((v) => isPlainObject(v) && typeof v.t === "number")) {
      return value.filter((k) => {
        if (!inPointRange(k.t, from, to)) return false;
        if (id !== undefined && k.id !== id) return false;
        if (search && !matchesText(k, search)) return false;
        return true;
      });
    }
    return value.map((v) => filterTimedTree(v, { from, to, id, search }));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = filterTimedTree(v, { from, to, id, search });
    }
    return out;
  }
  return value;
};

const filterDocData = (docName, data, filters) => {
  const { from, to, track, id, search } = filters;
  const hasFilter =
    from !== undefined ||
    to !== undefined ||
    track !== undefined ||
    id !== undefined ||
    Boolean(search);
  if (data === null || data === undefined) return { data, totalCount: 0, filteredCount: 0 };

  if (docName === "cam" || docName === "shots") {
    const rows = Array.isArray(data) ? data : [];
    const filtered = !hasFilter
      ? rows
      : rows.filter((row) => {
          if (!inPointRange(row.t, from, to)) return false;
          if (id !== undefined && row.id !== id) return false;
          if (search && !matchesText(row, search)) return false;
          return true;
        });
    return { data: filtered, totalCount: rows.length, filteredCount: filtered.length };
  }

  if (docName === "lights") {
    const keys = Array.isArray(data) ? data : (data.keys ?? []);
    const filtered = !hasFilter
      ? keys
      : keys.filter((k) => {
          if (!inPointRange(k.t, from, to)) return false;
          if (id !== undefined && k.id !== id) return false;
          if (search && !matchesText(k, search)) return false;
          return true;
        });
    return {
      data: Array.isArray(data) ? filtered : { ...data, keys: filtered },
      totalCount: keys.length,
      filteredCount: filtered.length,
    };
  }

  if (docName === "text" || docName === "adjustment" || docName === "openfilm" || docName === "markers") {
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
    const filtered = !hasFilter
      ? items
      : items.filter((it) => {
          const itemFrom = it.from ?? it.t ?? 0;
          const itemTo = it.to ?? (it.duration !== undefined ? itemFrom + it.duration : itemFrom);
          if (it.to !== undefined || it.duration !== undefined) {
            if (!inSpanRange(itemFrom, itemTo, from, to)) return false;
          } else if (!inPointRange(itemFrom, from, to)) {
            return false;
          }
          if (track !== undefined && String(it.track ?? 0) !== String(track)) return false;
          if (id !== undefined && it.id !== id) return false;
          if (search && !matchesText(it, search)) return false;
          return true;
        });
    return {
      data: Array.isArray(data) ? filtered : { ...data, items: filtered },
      totalCount: items.length,
      filteredCount: filtered.length,
    };
  }

  if (docName === "sound") {
    const beds = Array.isArray(data.beds) ? data.beds : [];
    const sfx = Array.isArray(data.sfx) ? data.sfx : [];
    const tracks = Array.isArray(data.tracks) ? data.tracks : undefined;
    const fBeds = !hasFilter
      ? beds
      : beds.filter((b) => {
          if (!inSpanRange(b.from, b.to, from, to)) return false;
          if (track !== undefined && String(b.track ?? "") !== String(track)) return false;
          if (id !== undefined && b.id !== id) return false;
          if (search && !matchesText(b, search)) return false;
          return true;
        });
    const fSfx = !hasFilter
      ? sfx
      : sfx.filter((s) => {
          const end = s.length !== undefined ? s.at + s.length : s.at;
          if (s.length !== undefined ? !inSpanRange(s.at, end, from, to) : !inPointRange(s.at, from, to)) {
            return false;
          }
          if (track !== undefined && String(s.track ?? "") !== String(track)) return false;
          if (id !== undefined && s.id !== id) return false;
          if (search && !matchesText(s, search)) return false;
          return true;
        });
    const fTracks =
      tracks && track !== undefined
        ? tracks.filter((t) => String(t.id) === String(track) || t.name === String(track))
        : tracks;
    return {
      data: {
        ...data,
        beds: fBeds,
        sfx: fSfx,
        ...(fTracks !== undefined ? { tracks: fTracks } : {}),
      },
      totalCount: beds.length + sfx.length,
      filteredCount: fBeds.length + fSfx.length,
    };
  }

  if (docName.startsWith("keys/")) {
    const filtered = hasFilter ? filterTimedTree(data, { from, to, id, search }) : data;
    return { data: filtered, totalCount: null, filteredCount: null };
  }

  return { data, totalCount: null, filteredCount: null };
};

const listAllReadableDocs = (ctx) => {
  const fromClient = typeof ctx.client.listDocs === "function" ? ctx.client.listDocs() : null;
  if (Array.isArray(fromClient) && fromClient.length) {
    return fromClient.map((d) => d.name);
  }
  const conf = readPackageConfig(ctx.projectDir);
  const keyDocs = Object.keys(conf.keyFiles ?? {}).map((_, i) => `keys/${i}`);
  return [...BUILTIN_DOC_NAMES, ...keyDocs];
};

const collectClockState = async (ctx) => {
  const conf = readPackageConfig(ctx.projectDir);
  const edit = readEditConfig(ctx.projectDir);
  const [camRes, shotsRes, timingRes] = await Promise.all([
    ctx.read("cam").catch(() => null),
    ctx.read("shots").catch(() => null),
    ctx.read("timing").catch(() => null),
  ]);
  const voiceWarp = edit.voice?.warp ?? [];
  const camRows = Array.isArray(camRes?.data) ? camRes.data : [];
  const rawShots = Array.isArray(shotsRes?.data) ? shotsRes.data : [];
  const timing = timingRes?.data ?? {};
  const maxCam = camRows.reduce((m, k) => Math.max(m, k?.t ?? 0), 0);
  const sourceDuration =
    typeof edit.end === "number" ? warp(voiceWarp, edit.end, 0, 1) : Math.max(maxCam, 8);
  const warpedShots = rawShots.map((s, i) => ({
    ...s,
    index: i,
    sceneT: warp(voiceWarp, s.t ?? 0, 0, 1),
    t: warp(voiceWarp, s.t ?? 0, 0, 1),
  }));
  const pictureClock = compileTiming(timing, sourceDuration);
  const cameraClock = compileCameraClock(pictureClock, warpedShots);
  const layerClocks = Object.fromEntries(
    LINKAGE_KINDS.map((kind) => [kind, compileLayerTiming(timing, sourceDuration, kind)]),
  );
  return {
    conf,
    edit,
    voiceWarp,
    camRows,
    shots: warpedShots,
    timing,
    sourceDuration,
    pictureClock,
    cameraClock,
    layerClocks,
  };
};

const SEQ_FILE_RE = /^([A-Za-z][A-Za-z0-9_-]*[_-])?(\d{1,7})\.(png|jpg|jpeg|webp|mp4|mkv|webm)$/i;

const probeMissingRenderChunks = (projectDir) => {
  const rendersDir = join(projectDir, "renders");
  if (!existsSync(rendersDir)) return [];
  const missing = [];

  const scanDir = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const groups = new Map();
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "live") scanDir(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === "chunks.json") {
        try {
          const manifest = JSON.parse(stripBom(readFileSync(full, "utf8")));
          const list = Array.isArray(manifest) ? manifest : (manifest?.chunks ?? []);
          for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const fname = typeof c === "string" ? c : c?.file;
            if (!fname) continue;
            const abs = assertInsideDir(dir, fname, "Render chunk");
            if (!existsSync(abs)) {
              missing.push({
                kind: "chunk-manifest",
                dir: relative(projectDir, dir).replaceAll("\\", "/"),
                index: i,
                expectedFile: fname,
                error: `Missing render chunk "${fname}" listed in chunks.json`,
              });
            }
          }
        } catch {}
        continue;
      }
      const m = SEQ_FILE_RE.exec(entry.name);
      if (!m) continue;
      const prefix = m[1] ?? "";
      const digits = m[2];
      const ext = m[3].toLowerCase();
      const idx = Number(digits);
      if (!Number.isSafeInteger(idx)) continue;
      const key = `${prefix}|${ext}`;
      if (!groups.has(key)) {
        groups.set(key, { prefix, ext, pad: digits.length, indices: new Set() });
      }
      const g = groups.get(key);
      g.indices.add(idx);
      if (digits.length > g.pad) g.pad = digits.length;
    }

    for (const g of groups.values()) {
      if (g.indices.size < 2) continue;
      const sorted = [...g.indices].sort((a, b) => a - b);
      const minIdx = sorted[0];
      const maxIdx = sorted.at(-1);
      if (maxIdx - minIdx > 100_000) continue;
      const missingIndices = [];
      for (let i = minIdx; i <= maxIdx; i++) {
        if (!g.indices.has(i)) missingIndices.push(i);
      }
      if (missingIndices.length) {
        const relDir = relative(projectDir, dir).replaceAll("\\", "/");
        const isVideo = g.ext === "mp4" || g.ext === "mkv" || g.ext === "webm";
        const expectedSample = missingIndices
          .slice(0, 10)
          .map((n) => `${g.prefix}${String(n).padStart(g.pad, "0")}.${g.ext}`);
        missing.push({
          kind: isVideo ? "render-chunk-gap" : "sequence-frame-gap",
          dir: relDir,
          prefix: g.prefix,
          ext: g.ext,
          range: [minIdx, maxIdx],
          missingCount: missingIndices.length,
          missingIndices: missingIndices.slice(0, 50),
          expectedFiles: expectedSample,
          error: `${missingIndices.length} missing ${isVideo ? "render chunk" : "sequence frame"}(s) in ${relDir} (${expectedSample.join(", ")})`,
        });
      }
    }
  };

  scanDir(rendersDir);
  return missing;
};

const describeZodSchema = (schema, depth = 0) => {
  if (!schema || depth > 8) return { type: "any" };
  const def = schema.def ?? schema._zod?.def;
  if (!def) return { type: "any" };

  if (def.type === "optional" || def.type === "default") {
    const inner = describeZodSchema(def.innerType, depth + 1);
    return { ...inner, optional: true };
  }
  if (def.type === "nullable") {
    const inner = describeZodSchema(def.innerType, depth + 1);
    return { ...inner, nullable: true };
  }
  if (def.type === "enum") {
    return { type: "enum", enum: Object.values(def.entries ?? {}) };
  }
  if (def.type === "literal") {
    const vals = Array.isArray(def.values) ? def.values : [def.value];
    return { type: "literal", enum: vals };
  }
  if (def.type === "boolean") return { type: "boolean" };
  if (def.type === "null") return { type: "null" };
  if (def.type === "unknown" || def.type === "any") return { type: "any" };

  if (def.type === "number" || def.type === "int") {
    const out = { type: "number" };
    if (def.type === "int") out.integer = true;
    for (const c of def.checks ?? []) {
      const cd = c?._zod?.def ?? c?.def;
      if (!cd) continue;
      if (cd.check === "greater_than") {
        if (cd.inclusive) out.min = cd.value;
        else out.exclusiveMin = cd.value;
      } else if (cd.check === "less_than") {
        if (cd.inclusive) out.max = cd.value;
        else out.exclusiveMax = cd.value;
      } else if (cd.check === "number_format" && String(cd.format).includes("int")) {
        out.integer = true;
      }
    }
    return out;
  }

  if (def.type === "string") {
    const out = { type: "string" };
    for (const c of def.checks ?? []) {
      const cd = c?._zod?.def ?? c?.def;
      if (!cd) continue;
      if (cd.check === "min_length") out.minLength = cd.minimum;
      else if (cd.check === "max_length") out.maxLength = cd.maximum;
      else if (cd.check === "string_format" && cd.pattern instanceof RegExp) {
        out.pattern = cd.pattern.source;
      }
    }
    return out;
  }

  if (def.type === "array") {
    const out = { type: "array", items: describeZodSchema(def.element, depth + 1) };
    for (const c of def.checks ?? []) {
      const cd = c?._zod?.def ?? c?.def;
      if (cd?.check === "min_length") out.minItems = cd.minimum;
      else if (cd?.check === "max_length") out.maxItems = cd.maximum;
    }
    return out;
  }

  if (def.type === "tuple") {
    return {
      type: "tuple",
      items: (def.items ?? []).map((it) => describeZodSchema(it, depth + 1)),
    };
  }

  if (def.type === "object") {
    const fields = {};
    const shape = def.shape ?? schema.shape ?? {};
    for (const [k, v] of Object.entries(shape)) {
      fields[k] = describeZodSchema(v, depth + 1);
    }
    return {
      type: "object",
      loose: Boolean(def.catchall),
      fields,
    };
  }

  if (def.type === "record") {
    return {
      type: "record",
      key: describeZodSchema(def.keyType, depth + 1),
      value: describeZodSchema(def.valueType, depth + 1),
    };
  }

  if (def.type === "union") {
    return {
      type: "union",
      options: (def.options ?? []).map((opt) => describeZodSchema(opt, depth + 1)),
    };
  }

  if (def.type === "intersection") {
    return {
      type: "intersection",
      left: describeZodSchema(def.left, depth + 1),
      right: describeZodSchema(def.right, depth + 1),
    };
  }

  return { type: String(def.type ?? "any") };
};

const discoverDiskJobs = (projectDir) => {
  const jobs = [];
  const roots = [
    { base: join(projectDir, "renders"), nameFilter: (n) => n === "job.json" },
    { base: join(projectDir, ".studio", "jobs"), nameFilter: (n) => n.endsWith(".json") },
  ];

  const walk = (dir, nameFilter) => {
    if (!existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, nameFilter);
        continue;
      }
      if (!entry.isFile() || !nameFilter(entry.name)) continue;
      try {
        const abs = assertInsideDir(projectDir, full, "Job metadata");
        const parsed = JSON.parse(stripBom(readFileSync(abs, "utf8")));
        if (!isPlainObject(parsed)) continue;
        const pid = Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null;
        const alive = pid !== null ? isProcessAlive(pid) : false;
        const rel = relative(projectDir, abs).replaceAll("\\", "/");
        const key = String(parsed.key ?? parsed.jobId ?? parsed.id ?? rel);
        const jobId = String(parsed.jobId ?? parsed.id ?? key);
        const status =
          parsed.status ?? (parsed.cancelledAt ? "cancelled" : alive ? "running" : "exited");
        jobs.push({
          key,
          jobId,
          source: "disk",
          pid,
          alive,
          status,
          say: parsed.say ?? parsed.label ?? key,
          startedAt: parsed.startedAt ?? parsed.when ?? null,
          file: rel,
          absFile: abs,
        });
      } catch {}
    }
  };

  for (const r of roots) walk(r.base, r.nameFilter);
  return jobs;
};

const fetchStudioJobs = async (projectDir, offline) => {
  if (offline) return { jobs: [], studioPort: null };
  const studio = detectStudio(projectDir);
  if (!studio?.port) return { jobs: [], studioPort: null };
  try {
    const res = await fetch(`http://127.0.0.1:${studio.port}/api/activity`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return { jobs: [], studioPort: studio.port };
    const body = await res.json();
    const running = Array.isArray(body?.running) ? body.running : [];
    const jobs = running.map((a) => {
      const pid = Number.isInteger(a?.job?.pid) && a.job.pid > 0 ? a.job.pid : null;
      const alive = pid !== null ? isProcessAlive(pid) : true;
      const key = String(a?.job?.key ?? a?.id ?? "studio-job");
      return {
        key,
        jobId: String(a?.id ?? key),
        source: "studio",
        pid,
        alive,
        status: alive ? "running" : "stale",
        say: a?.say ?? key,
        startedAt: a?.when ? new Date(a.when).toISOString() : null,
      };
    });
    return { jobs, studioPort: studio.port };
  } catch {
    return { jobs: [], studioPort: null };
  }
};

export const registerInspectCommands = (registry) => {
  registry.register({
    id: "inspect.summary",
    namespace: "inspect",
    summary: "Summarize the entire film: durations, timelines, shots, audio, text, lights, and Studio status",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const state = await collectClockState(ctx);
      const [soundRes, textRes, lightsRes, adjRes, markersRes, openRes, studioStatus] =
        await Promise.all([
          ctx.read("sound").catch(() => null),
          ctx.read("text").catch(() => null),
          ctx.read("lights").catch(() => null),
          ctx.read("adjustment").catch(() => null),
          ctx.read("markers").catch(() => null),
          ctx.read("openfilm").catch(() => null),
          typeof ctx.client.status === "function" ? ctx.client.status().catch(() => null) : null,
        ]);
      const pkgPath = join(ctx.projectDir, "package.json");
      let pkgName = basename(ctx.projectDir);
      if (existsSync(pkgPath)) {
        try {
          pkgName = JSON.parse(stripBom(readFileSync(pkgPath, "utf8"))).name ?? pkgName;
        } catch {}
      }
      const lightKeys = Array.isArray(lightsRes?.data)
        ? lightsRes.data
        : (lightsRes?.data?.keys ?? []);
      const markerItems = Array.isArray(markersRes?.data?.items)
        ? markersRes.data.items
        : Array.isArray(markersRes?.data)
          ? markersRes.data
          : [];
      const keyFiles = Object.entries(state.conf.keyFiles ?? {}).map(([rel, edit], idx) => ({
        doc: `keys/${idx}`,
        edit,
        rel,
      }));
      return {
        result: {
          film: pkgName,
          projectDir: ctx.projectDir,
          ratio: state.conf.ratio ?? "16:9",
          durations: {
            voiceEnd: state.edit.end ?? null,
            sceneDuration: state.sourceDuration,
            heardDuration: state.pictureClock.duration,
            layers: Object.fromEntries(
              Object.entries(state.layerClocks).map(([k, c]) => [k, c.duration]),
            ),
          },
          counts: {
            shots: state.shots.length,
            camKeys: state.camRows.length,
            camCuts: state.camRows.filter((k) => k.cut).length,
            speeds: state.timing.speeds?.length ?? 0,
            freezes: state.timing.freezes?.length ?? 0,
            cuts: state.timing.cuts?.length ?? 0,
            gaps: state.timing.gaps?.length ?? 0,
            velocity: state.timing.velocity?.length ?? 0,
            beds: soundRes?.data?.beds?.length ?? 0,
            sfx: soundRes?.data?.sfx?.length ?? 0,
            audioTracks: soundRes?.data?.tracks?.length ?? 0,
            textItems: textRes?.data?.items?.length ?? 0,
            lightKeys: lightKeys.length,
            adjustmentItems: adjRes?.data?.items?.length ?? 0,
            markers: markerItems.length,
            openfilmItems: openRes?.data?.items?.length ?? 0,
            keyFiles: keyFiles.length,
          },
          shots: state.shots.map((s, i) => ({
            index: i,
            id: s.id ?? null,
            name: s.name ?? null,
            t: s.t,
            heardFrom: state.pictureClock.outputAt(s.t, "after"),
            heardTo: state.pictureClock.outputAt(
              state.shots[i + 1]?.t ?? state.sourceDuration,
              "before",
            ),
            cameraClock: s.cameraClock ?? "scene",
          })),
          keyFiles,
          studio: studioStatus ?? { mode: ctx.client.mode ?? "offline" },
        },
      };
    },
  });

  registry.register({
    id: "inspect.doc",
    namespace: "inspect",
    summary: "Inspect a timeline document with optional time/shot/track/id/search filtering",
    effect: "read",
    params: {
      doc: { type: "string", required: true },
      from: { type: "time" },
      to: { type: "time" },
      shot: { type: ["number", "string"] },
      track: { type: ["number", "string"] },
      id: { type: "string" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const canonical = resolveDocName(params.doc, ctx.projectDir);
      const got = await ctx.read(canonical);
      const win = await resolveFilterWindow(params, ctx);
      const filtered = filterDocData(canonical, got.data, {
        from: win.from,
        to: win.to,
        track: params.track,
        id: params.id,
        search: params.search,
      });
      return {
        result: {
          doc: canonical,
          version: got.version,
          exists: got.exists,
          humanDraftActive: Boolean(got.humanDraftActive),
          protected: got.protected ?? [],
          ...(win.shotInfo ? { shot: win.shotInfo } : {}),
          totalCount: filtered.totalCount,
          filteredCount: filtered.filteredCount,
          data: filtered.data,
        },
      };
    },
  });

  registry.register({
    id: "inspect.all",
    namespace: "inspect",
    summary: "Inspect all timeline documents in the film with optional filtering",
    effect: "read",
    params: {
      from: { type: "time" },
      to: { type: "time" },
      shot: { type: ["number", "string"] },
      track: { type: ["number", "string"] },
      id: { type: "string" },
      search: { type: "string" },
      clock: { type: "string", default: "scene" },
    },
    async run(params, ctx) {
      const win = await resolveFilterWindow(params, ctx);
      const docNames = listAllReadableDocs(ctx);
      const docs = {};
      for (const name of docNames) {
        const got = await ctx.read(name).catch(() => null);
        if (!got || !got.exists) continue;
        const filtered = filterDocData(name, got.data, {
          from: win.from,
          to: win.to,
          track: params.track,
          id: params.id,
          search: params.search,
        });
        docs[name] = {
          version: got.version,
          humanDraftActive: Boolean(got.humanDraftActive),
          protected: got.protected ?? [],
          totalCount: filtered.totalCount,
          filteredCount: filtered.filteredCount,
          data: filtered.data,
        };
      }
      const studio =
        typeof ctx.client.status === "function" ? await ctx.client.status().catch(() => null) : null;
      return {
        result: {
          projectDir: ctx.projectDir,
          studio,
          ...(win.shotInfo ? { shot: win.shotInfo } : {}),
          docs,
        },
      };
    },
  });

  registry.register({
    id: "inspect.clocks",
    namespace: "inspect",
    summary: "Map heard, scene, narration (voice), camera, and layer clocks across spans or at a time",
    effect: "read",
    params: {
      at: { type: "time" },
      clock: { type: "string", default: "heard" },
      from: { type: "time" },
      to: { type: "time" },
      step: { type: "number" },
    },
    async run(params, ctx) {
      const state = await collectClockState(ctx);
      const mapAt = (t, inClock) => {
        const scene =
          inClock === "scene"
            ? t
            : inClock === "voice"
              ? warp(state.voiceWarp, t, 0, 1)
              : inClock === "camera"
                ? state.cameraClock.sourceAt(t)
                : state.pictureClock.sourceAt(t);
        const heard = state.pictureClock.outputAt(scene);
        const voice = warp(state.voiceWarp, scene, 1, 0);
        const camera = state.cameraClock.outputAt(scene);
        const worldFrame = frameAt(state.pictureClock, heard);
        const seg = segmentAt(state.pictureClock, heard);
        const shotIdx = state.shots.findLastIndex((s) => s.t <= scene + 1e-9);
        const vel = velocityAt(state.timing.velocity, worldFrame);
        return {
          heard,
          scene,
          voice,
          camera,
          worldFrame,
          shotIndex: shotIdx >= 0 ? shotIdx : null,
          shotName: shotIdx >= 0 ? (state.shots[shotIdx].name ?? null) : null,
          segment: seg ?? null,
          velocity: vel,
          layers: Object.fromEntries(
            Object.entries(state.layerClocks).map(([k, lc]) => [
              k,
              { at: lc.sourceAt(heard), outputAt: lc.outputAt(scene) },
            ]),
          ),
        };
      };

      const point =
        params.at !== undefined
          ? mapAt(parseTimeValue(params.at, { allowNegative: false }), params.clock ?? "heard")
          : null;

      const spans = state.shots.map((s, i) => {
        const sceneFrom = s.t;
        const sceneTo = state.shots[i + 1]?.t ?? state.sourceDuration;
        return {
          shotIndex: i,
          id: s.id ?? null,
          name: s.name ?? null,
          cameraClock: s.cameraClock ?? "scene",
          voiceFrom: warp(state.voiceWarp, sceneFrom, 1, 0),
          voiceTo: warp(state.voiceWarp, sceneTo, 1, 0),
          sceneFrom,
          sceneTo,
          heardFrom: state.pictureClock.outputAt(sceneFrom, "after"),
          heardTo: state.pictureClock.outputAt(sceneTo, "before"),
          cameraFrom: state.cameraClock.outputAt(sceneFrom, "after"),
          cameraTo: state.cameraClock.outputAt(sceneTo, "before"),
        };
      });

      const samples = [];
      if (params.step && params.step > 0) {
        const lo =
          params.from !== undefined ? parseTimeValue(params.from) : 0;
        const hi =
          params.to !== undefined ? parseTimeValue(params.to) : state.pictureClock.duration;
        for (let t = lo; t <= hi + 1e-9; t += params.step) {
          samples.push(mapAt(+t.toFixed(6), params.clock ?? "heard"));
        }
      }

      return {
        result: {
          sceneDuration: state.sourceDuration,
          heardDuration: state.pictureClock.duration,
          segments: state.pictureClock.segments,
          spans,
          ...(point ? { at: point } : {}),
          ...(samples.length ? { samples } : {}),
        },
      };
    },
  });

  registry.register({
    id: "inspect.locks",
    namespace: "inspect",
    summary: "Inspect Studio connection status, active human drafts, protected guards, and collaboration notices",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const studio =
        typeof ctx.client.status === "function"
          ? await ctx.client.status()
          : { studioRunning: false, mode: "offline", activeDrafts: [] };
      const docs = {};
      for (const name of listAllReadableDocs(ctx)) {
        const got = await ctx.read(name).catch(() => null);
        if (!got) continue;
        if (got.exists || (got.protected?.length ?? 0) > 0 || (got.notices?.length ?? 0) > 0 || got.humanDraftActive) {
          docs[name] = {
            version: got.version,
            humanDraftActive: Boolean(got.humanDraftActive),
            protected: got.protected ?? [],
            protectedLabels: got.protectedLabels ?? [],
            noticesCount: got.notices?.length ?? 0,
            latestNotice: got.notices?.at(-1) ?? null,
          };
        }
      }
      const lockDir = join(ctx.projectDir, ".studio");
      const lockFiles = existsSync(lockDir)
        ? readdirSync(lockDir, { recursive: true, encoding: "utf8" }).filter((f) =>
            String(f).endsWith(".lock"),
          )
        : [];
      return {
        result: {
          mode: ctx.client.mode ?? "offline",
          studio,
          activeDrafts: studio?.activeDrafts ?? [],
          lockFiles,
          docs,
        },
      };
    },
  });

  registry.register({
    id: "inspect.health",
    namespace: "inspect",
    summary: "Verify schema validity, missing media/sound files, and broken cross-timeline references",
    effect: "read",
    params: {
      allowOffline: { type: "boolean", default: false },
    },
    async run(params, ctx) {
      const allowOffline = Boolean(params.allowOffline || ctx.allowOffline);
      const conf = readPackageConfig(ctx.projectDir);
      const files = contractFiles(ctx.projectDir);
      const schemaIssues = checkFiles(files);

      const stagedDocs = new Map();
      for (const name of listAllReadableDocs(ctx)) {
        const got = await ctx.read(name).catch(() => null);
        if (got?.exists) stagedDocs.set(name, got.data);
      }
      for (const [doc, data] of stagedDocs) {
        if (doc === "markers") continue;
        const schema = files[conf[`${doc}Timeline`]]?.[0];
        if (schema) {
          const issues = schemaProblems(schema, data, doc);
          for (const iss of issues) {
            if (!schemaIssues.includes(iss)) schemaIssues.push(iss);
          }
        }
      }

      const offlineMedia = [];
      const brokenRefs = [];
      const warnings = [];

      const soundDoc = stagedDocs.get("sound");
      if (soundDoc) {
        let soundSvc = null;
        try {
          soundSvc = openSound(ctx.projectDir, conf);
        } catch (err) {
          warnings.push(`Sound lookup unavailable: ${err.message}`);
        }
        if (soundDoc.voice) {
          const narName = soundDoc.narration ?? "narration";
          const narRel = conf.soundSources?.[narName] ?? "assets/public/agent/full_voice.wav";
          const narAbs = join(ctx.projectDir, narRel);
          if (!existsSync(narAbs)) {
            offlineMedia.push({
              doc: "sound",
              item: narName,
              kind: "voice",
              path: narRel,
              error: `Missing voice audio file "${narRel}"`,
            });
          }
        }
        for (const [listName, list] of [
          ["beds", soundDoc.beds ?? []],
          ["sfx", soundDoc.sfx ?? []],
        ]) {
          for (let i = 0; i < list.length; i++) {
            const clip = list[i];
            if (!clip?.name) continue;
            const resolved = soundSvc ? soundSvc.fileOf(clip.name) : null;
            if (!resolved) {
              offlineMedia.push({
                doc: "sound",
                item: `${listName}[${i}]`,
                name: clip.name,
                kind: listName,
                error: `Sound "${clip.name}" not found in film SFX or vault`,
              });
            }
          }
        }
      }

      const camDoc = stagedDocs.get("cam");
      if (Array.isArray(camDoc)) {
        const camIds = new Set(camDoc.map((k) => k.id).filter(Boolean));
        for (let i = 0; i < camDoc.length; i++) {
          const k = camDoc[i];
          if (typeof k.tailId === "string" && !camIds.has(k.tailId)) {
            brokenRefs.push({
              doc: "cam",
              index: i,
              field: "tailId",
              ref: k.tailId,
              error: `cam[${i}].tailId="${k.tailId}" points to missing key`,
            });
          }
        }
      }

      const shotsDoc = stagedDocs.get("shots");
      if (Array.isArray(shotsDoc)) {
        for (let i = 0; i < shotsDoc.length; i++) {
          const s = shotsDoc[i];
          const nextT = shotsDoc[i + 1]?.t ?? Infinity;
          for (const [hi, h] of (s.hits ?? []).entries()) {
            if (h.t < s.t - 1e-6 || h.t >= nextT + 1e-6) {
              warnings.push(`shots[${i}].hits[${hi}].t=${h.t} lies outside shot [${s.t}, ${nextT})`);
            }
          }
        }
      }

      const missingRenderChunks = probeMissingRenderChunks(ctx.projectDir);
      for (const m of missingRenderChunks) {
        warnings.push(m.error);
      }

      const healthy =
        schemaIssues.length === 0 &&
        brokenRefs.length === 0 &&
        missingRenderChunks.length === 0 &&
        (allowOffline || offlineMedia.length === 0);
      const report = {
        healthy,
        allowOffline,
        schemaIssues,
        offlineMedia,
        brokenRefs,
        missingRenderChunks,
        warnings,
      };

      if (!healthy) {
        return {
          ok: false,
          error:
            offlineMedia.length && !allowOffline
              ? `${offlineMedia.length} offline/missing media item(s) found (pass --allow-offline to permit)`
              : missingRenderChunks.length
                ? missingRenderChunks[0].error
                : schemaIssues[0] ?? brokenRefs[0]?.error ?? "Health check failed",
          code:
            offlineMedia.length && !allowOffline
              ? "OFFLINE_MEDIA"
              : missingRenderChunks.length
                ? "MISSING_RENDER_CHUNKS"
                : "HEALTH_ERROR",
          result: report,
          warnings,
          exitCode: 1,
        };
      }
      return { result: report, warnings };
    },
  });

  registry.register({
    id: "diff.doc",
    namespace: "diff",
    summary: "Compare a document against a base version, collaboration ancestor, or recovery snapshot",
    effect: "read",
    params: {
      doc: { type: "string" },
      base: { type: "string" },
    },
    async run(params, ctx) {
      const targetDocs = params.doc
        ? [resolveDocName(params.doc, ctx.projectDir)]
        : listAllReadableDocs(ctx);
      let snapRelMap = null;
      if (params.base) {
        if (/^[A-Za-z0-9_.:-]+$/.test(params.base)) {
          const snapPath = assertInsideDir(
            ctx.projectDir,
            join(".studio", "recovery", `${params.base}.json`),
            "Recovery snapshot",
          );
          if (existsSync(snapPath)) {
            const snap = JSON.parse(stripBom(readFileSync(snapPath, "utf8")));
            if (Array.isArray(snap?.files)) {
              snapRelMap = new Map();
              for (const entry of snap.files) {
                const parsed =
                  entry.existed && typeof entry.content === "string"
                    ? JSON.parse(stripBom(entry.content))
                    : null;
                snapRelMap.set(entry.rel, parsed);
              }
            }
          }
        }
        if (!snapRelMap && typeof ctx.client.recovery?.list === "function") {
          const snaps = await ctx.client.recovery.list();
          const found = snaps.find((s) => s.id === params.base);
          if (found?.docs) {
            snapRelMap = new Map(Object.entries(found.docs));
          }
        }
      }

      const relOfDoc = (docName) => {
        try {
          return typeof ctx.client.resolveDoc === "function"
            ? ctx.client.resolveDoc(docName).rel
            : docName;
        } catch {
          return docName;
        }
      };

      const lookupCollabVersion = (rel, targetVersion) => {
        const key = createHash("sha256").update(rel).digest("hex");
        const collabFile = join(ctx.projectDir, ".studio", "collaboration", `${key}.json`);
        if (!existsSync(collabFile)) return { found: false, data: undefined };
        try {
          const state = JSON.parse(stripBom(readFileSync(collabFile, "utf8")));
          const versions = Array.isArray(state?.versions) ? state.versions : [];
          if (targetVersion) {
            const hit = versions.find((v) => v?.version === targetVersion);
            return hit ? { found: true, data: hit.data } : { found: false, data: undefined };
          }
          if (versions.length >= 2) {
            return { found: true, data: versions.at(-2).data };
          }
        } catch {}
        return { found: false, data: undefined };
      };

      const stagedBeforeMap = new Map();
      const overlayDiffs = ctx.overlay.getDiffs();
      for (const [k, v] of Object.entries(overlayDiffs)) {
        if (v && Object.hasOwn(v, "before")) stagedBeforeMap.set(k, v.before);
      }

      let foundBaseMatch = !params.base || Boolean(snapRelMap);
      const diffs = {};
      for (const docName of targetDocs) {
        const cur = await ctx.read(docName).catch(() => null);
        if (!cur) continue;
        const rel = relOfDoc(docName);
        let before;
        if (snapRelMap) {
          before = snapRelMap.has(rel)
            ? snapRelMap.get(rel)
            : snapRelMap.has(docName)
              ? snapRelMap.get(docName)
              : cur.data;
        } else if (params.base) {
          const hit = lookupCollabVersion(rel, params.base);
          if (hit.found) {
            foundBaseMatch = true;
            before = hit.data;
          } else {
            before = cur.data;
          }
        } else if (stagedBeforeMap.has(docName)) {
          before = stagedBeforeMap.get(docName);
        } else {
          const prev = lookupCollabVersion(rel, null);
          before = prev.found ? prev.data : cur.data;
        }
        const diff =
          typeof ctx.client.diff === "function"
            ? ctx.client.diff(before, cur.data)
            : { changed: true, paths: computeSimpleDiff(before, cur.data) };
        if (params.doc || diff.changed) diffs[docName] = diff;
      }

      if (params.base && !foundBaseMatch) {
        throw new OpError(`Base snapshot or version "${params.base}" not found`, "NOT_FOUND");
      }
      return { result: { base: params.base ?? null, diffs } };
    },
  });

  registry.register({
    id: "events.list",
    namespace: "events",
    summary: "List deduplicated collaboration and engine events",
    effect: "read",
    params: {
      since: { type: "number" },
    },
    async run(params, ctx) {
      const raw =
        typeof ctx.client.events?.list === "function"
          ? await ctx.client.events.list(params.since)
          : [];
      const events = Array.isArray(raw) ? raw : (raw?.events ?? []);
      const head = Array.isArray(raw) ? events.length : (raw?.head ?? events.length);
      const total = Array.isArray(raw) ? events.length : (raw?.total ?? events.length);
      return { result: { events, head, total } };
    },
  });

  registry.register({
    id: "events.clear",
    namespace: "events",
    summary: "Clear collaboration event log",
    effect: "write",
    params: {},
    async run(_params, ctx) {
      if (ctx.dryRun) {
        return { changed: [], result: { cleared: false, dryRun: true } };
      }
      if (typeof ctx.client.events?.clear === "function") {
        await ctx.client.events.clear();
      }
      return { changed: [], result: { cleared: true } };
    },
  });

  registry.register({
    id: "recover.list",
    namespace: "recover",
    summary: "List recovery snapshots in .studio/recovery/",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const snapshots =
        typeof ctx.client.recovery?.list === "function"
          ? await ctx.client.recovery.list()
          : [];
      return { result: { snapshots } };
    },
  });

  registry.register({
    id: "recover.snapshot",
    namespace: "recover",
    summary: "Create a manual recovery snapshot of specified or all existing timelines",
    effect: "write",
    params: {
      reason: { type: "string", default: "manual" },
      docs: { type: "array" },
    },
    async run(params, ctx) {
      if (typeof ctx.client.recovery?.snapshot !== "function") {
        throw new OpError("Recovery snapshot is not supported by active client", "UNSUPPORTED");
      }
      if (ctx.dryRun) {
        return {
          changed: [],
          result: { reason: params.reason, docs: params.docs ?? null, dryRun: true },
        };
      }
      const snap = await ctx.client.recovery.snapshot(params.reason, params.docs);
      return { changed: [], result: snap };
    },
  });

  registry.register({
    id: "recover.restore",
    namespace: "recover",
    summary: "Restore a recovery snapshot by id",
    effect: "write",
    params: {
      id: { type: "string", required: true },
    },
    async run(params, ctx) {
      if (typeof ctx.client.recovery?.restore !== "function") {
        throw new OpError("Recovery restore is not supported by active client", "UNSUPPORTED");
      }
      if (ctx.dryRun) {
        const snaps =
          typeof ctx.client.recovery?.list === "function"
            ? await ctx.client.recovery.list()
            : [];
        const found = snaps.find((s) => s.id === params.id);
        if (!found) {
          throw new OpError(`Recovery snapshot "${params.id}" not found`, "NOT_FOUND");
        }
        return {
          changed: [],
          result: {
            id: found.id,
            restored: (found.files ?? []).map((f) => f.rel),
            dryRun: true,
          },
        };
      }
      const res = await ctx.client.recovery.restore(params.id);
      return { changed: res?.restored ?? [], result: res };
    },
  });

  registry.register({
    id: "recover.undo",
    namespace: "recover",
    summary: "Restore the latest agent recovery checkpoint without touching human Ctrl+Z undo",
    effect: "write",
    params: {},
    async run(_params, ctx) {
      if (
        typeof ctx.client.recovery?.list !== "function" ||
        typeof ctx.client.recovery?.restore !== "function"
      ) {
        throw new OpError("Recovery undo is not supported by active client", "UNSUPPORTED");
      }
      const snaps = await ctx.client.recovery.list();
      const target =
        snaps.find((s) => !String(s.reason ?? "").startsWith("before-restore:")) ?? snaps[0];
      if (!target) {
        throw new OpError("No recovery snapshot available to undo", "NOT_FOUND");
      }
      if (ctx.dryRun) {
        return {
          changed: [],
          result: {
            undoneId: target.id,
            reason: target.reason ?? null,
            restored: (target.files ?? []).map((f) => f.rel),
            dryRun: true,
          },
        };
      }
      const res = await ctx.client.recovery.restore(target.id);
      return {
        changed: res?.restored ?? [],
        result: { undoneId: target.id, reason: target.reason ?? null, ...res },
      };
    },
  });

  registry.register({
    id: "recover.prune",
    namespace: "recover",
    summary: "Prune older recovery snapshots while keeping recent ones",
    effect: "write",
    params: {
      keep: { type: "number", default: 20 },
    },
    async run(params, ctx) {
      if (typeof ctx.client.recovery?.prune !== "function") {
        throw new OpError("Recovery prune is not supported by active client", "UNSUPPORTED");
      }
      if (!Number.isInteger(params.keep) || params.keep < 0) {
        throw new UsageError("keep must be a non-negative integer");
      }
      if (ctx.dryRun) {
        const snaps =
          typeof ctx.client.recovery?.list === "function"
            ? await ctx.client.recovery.list()
            : [];
        return {
          changed: [],
          result: {
            kept: Math.min(snaps.length, params.keep),
            removed: Math.max(0, snaps.length - params.keep),
            dryRun: true,
          },
        };
      }
      const res = await ctx.client.recovery.prune(params.keep);
      return { changed: [], result: res };
    },
  });

  registry.register({
    id: "inspect.gaps",
    namespace: "inspect",
    summary: "Detect blank or silent gaps between spans on target timeline lanes",
    effect: "read",
    params: {
      lanes: { type: ["array", "string"], default: ["text", "sound", "adjustment", "openfilm"] },
      minGapSec: { type: "number", default: 0.01 },
    },
    async run(params, ctx) {
      if (params.minGapSec < 0) throw new UsageError("minGapSec must be >= 0");
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const gaps = [];
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists || !got.data) continue;
        const spans = [];
        if (lane === "sound") {
          for (const b of got.data.beds ?? []) spans.push({ from: b.from, to: b.to });
        } else if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
          for (const it of got.data.items ?? []) spans.push({ from: it.from, to: it.to });
        }
        for (const g of findGapsInSpans(spans)) {
          const duration = round6(g.to - g.from);
          if (duration >= params.minGapSec - 1e-9) {
            gaps.push({ doc: lane, from: round6(g.from), to: round6(g.to), duration });
          }
        }
      }
      return { changed: [], result: { minGapSec: params.minGapSec, count: gaps.length, gaps } };
    },
  });

  registry.register({
    id: "inspect.overlaps",
    namespace: "inspect",
    summary: "Detect overlapping items sharing the same track across target lanes",
    effect: "read",
    params: {
      lanes: { type: ["array", "string"], default: ["text", "sound", "adjustment", "openfilm"] },
    },
    async run(params, ctx) {
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const overlaps = [];
      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists || !got.data) continue;
        const raw =
          lane === "sound"
            ? (got.data.beds ?? [])
            : lane === "text" || lane === "adjustment" || lane === "openfilm"
              ? (got.data.items ?? [])
              : [];
        const defaultTrack = lane === "sound" ? "" : 0;
        const byTrack = new Map();
        raw.forEach((it, index) => {
          const tr = String(it.track ?? defaultTrack);
          if (!byTrack.has(tr)) byTrack.set(tr, []);
          byTrack.get(tr).push({ item: it, index });
        });
        for (const [track, list] of byTrack) {
          list.sort((a, b) => a.item.from - b.item.from || a.item.to - b.item.to);
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const a = list[i].item;
              const b = list[j].item;
              if (b.from >= a.to - 1e-6) break;
              const ovFrom = Math.max(a.from, b.from);
              const ovTo = Math.min(a.to, b.to);
              if (ovTo > ovFrom + 1e-6) {
                overlaps.push({
                  doc: lane,
                  track: lane === "sound" ? track : Number(track),
                  from: round6(ovFrom),
                  to: round6(ovTo),
                  duration: round6(ovTo - ovFrom),
                  a: { id: a.id ?? null, index: list[i].index, from: a.from, to: a.to },
                  b: { id: b.id ?? null, index: list[j].index, from: b.from, to: b.to },
                });
              }
            }
          }
        }
      }
      return { changed: [], result: { count: overlaps.length, overlaps } };
    },
  });

  registry.register({
    id: "inspect.flashFrames",
    namespace: "inspect",
    summary: "Detect accidental short micro-clips or shots shorter than minFrames",
    effect: "read",
    params: {
      lanes: {
        type: ["array", "string"],
        default: ["shots", "text", "sound", "adjustment", "openfilm"],
      },
      minFrames: { type: "number", default: 3 },
      fps: { type: "number", default: 30 },
    },
    async run(params, ctx) {
      if (!(params.fps > 0)) throw new UsageError("fps must be > 0");
      if (!(params.minFrames > 0)) throw new UsageError("minFrames must be > 0");
      const thresholdSec = round6(params.minFrames / params.fps);
      const lanes = await resolveLanes(params.lanes, false, ctx);
      const state = await collectClockState(ctx);
      const flashFrames = [];

      for (const lane of lanes) {
        const got = await ctx.read(lane).catch(() => null);
        if (!got?.exists || !got.data) continue;
        if (lane === "shots") {
          const rows = Array.isArray(got.data) ? got.data : [];
          for (let i = 0; i < rows.length; i++) {
            const from = rows[i].t;
            const to = rows[i + 1]?.t ?? state.sourceDuration;
            const dur = round6(to - from);
            if (dur > 0 && dur < thresholdSec - 1e-6) {
              flashFrames.push({
                doc: "shots",
                id: rows[i].id ?? null,
                index: i,
                from,
                to,
                duration: dur,
                frames: round6(dur * params.fps),
              });
            }
          }
        } else if (lane === "sound") {
          (got.data.beds ?? []).forEach((b, i) => {
            const dur = round6(b.to - b.from);
            if (dur < thresholdSec - 1e-6) {
              flashFrames.push({
                doc: "sound",
                id: b.id ?? null,
                index: i,
                from: b.from,
                to: b.to,
                duration: dur,
                frames: round6(dur * params.fps),
              });
            }
          });
        } else if (lane === "text" || lane === "adjustment" || lane === "openfilm") {
          (got.data.items ?? []).forEach((it, i) => {
            const dur = round6(it.to - it.from);
            if (dur < thresholdSec - 1e-6) {
              flashFrames.push({
                doc: lane,
                id: it.id ?? null,
                index: i,
                from: it.from,
                to: it.to,
                duration: dur,
                frames: round6(dur * params.fps),
              });
            }
          });
        }
      }

      return {
        changed: [],
        result: {
          minFrames: params.minFrames,
          fps: params.fps,
          thresholdSec,
          count: flashFrames.length,
          flashFrames,
        },
      };
    },
  });

  registry.register({
    id: "inspect.schema",
    namespace: "inspect",
    summary: "Expose machine-readable Zod field constraints, enums, and numeric ranges for timeline documents",
    effect: "read",
    params: {
      doc: { type: "string" },
    },
    async run(params, ctx) {
      if (params.doc) {
        const canonical = resolveDocName(params.doc, ctx.projectDir);
        const schema = schemaForDoc(canonical, ctx.projectDir);
        if (!schema) throw new OpError(`No schema found for document "${params.doc}"`, "NOT_FOUND");
        return {
          changed: [],
          result: {
            doc: canonical,
            schema: describeZodSchema(schema),
          },
        };
      }
      const docs = {};
      for (const name of BUILTIN_DOC_NAMES) {
        const schema = schemaForDoc(name, ctx.projectDir);
        if (schema) docs[name] = describeZodSchema(schema);
      }
      return { changed: [], result: { docs } };
    },
  });

  registry.register({
    id: "inspect.revision",
    namespace: "inspect",
    summary: "Return canonical SHA-256 project revision digest and per-document digests for CAS guards",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      if (typeof ctx.client.revision === "function") {
        return { changed: [], result: ctx.client.revision() };
      }
      const rev = computeProjectRevision(ctx.projectDir);
      return { changed: [], result: rev };
    },
  });

  registry.register({
    id: "perf.stats",
    namespace: "perf",
    summary: "Parse render frame-time logs and compute per-shot median ms, heavy >33ms stretches, and stage timings",
    effect: "read",
    params: {
      dir: { type: "string", default: "renders" },
      heavyMs: { type: "number", default: 33 },
    },
    async run(params, ctx) {
      if (!(params.heavyMs > 0)) throw new UsageError("heavyMs must be > 0");
      const targetDir = assertInsideDir(ctx.projectDir, params.dir, "Perf renders directory");
      const shotsRes = await ctx.read("shots").catch(() => null);
      const shots = Array.isArray(shotsRes?.data) ? shotsRes.data : [];
      const cuts = shots.slice(1).map((s) => s.t);

      const samples = [];
      const stages = {};
      const sources = [];
      const costLines = [];

      const scanPerf = (dir) => {
        if (!existsSync(dir)) return;
        let entries;
        try {
          entries = readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== "live") scanPerf(full);
            continue;
          }
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          const rel = relative(ctx.projectDir, full).replaceAll("\\", "/");
          if (
            lower === "perf.json" ||
            lower === "stats.json" ||
            lower === "render-stats.json" ||
            lower.endsWith(".perf.json")
          ) {
            try {
              const parsed = JSON.parse(stripBom(readFileSync(full, "utf8")));
              sources.push(rel);
              const rows = Array.isArray(parsed)
                ? parsed
                : Array.isArray(parsed?.frames)
                  ? parsed.frames
                  : Array.isArray(parsed?.samples)
                    ? parsed.samples
                    : [];
              for (const r of rows) {
                const t = Number(r?.t ?? r?.time ?? 0);
                const ms = Number(r?.ms ?? r?.frameMs ?? r?.durationMs);
                const sCount = Number(r?.samples ?? 1) || 1;
                if (Number.isFinite(t) && Number.isFinite(ms) && ms >= 0) {
                  samples.push({ t, ms, samples: sCount });
                }
              }
              if (isPlainObject(parsed?.stages)) {
                for (const [k, v] of Object.entries(parsed.stages)) {
                  if (typeof v === "number" && Number.isFinite(v)) stages[k] = v;
                }
              }
            } catch {}
          } else if (lower.endsWith(".log") || lower.endsWith(".txt")) {
            try {
              const text = readFileSync(full, "utf8");
              let matchedAny = false;
              for (const line of text.split(/\r?\n/)) {
                if (/^cost:/i.test(line.trim())) {
                  costLines.push(line.trim());
                  matchedAny = true;
                }
                const fm = /t\s*=\s*([0-9.]+)\s+.*?([0-9.]+)\s*ms/i.exec(line);
                if (fm) {
                  const t = Number(fm[1]);
                  const ms = Number(fm[2]);
                  if (Number.isFinite(t) && Number.isFinite(ms)) {
                    samples.push({ t, ms, samples: 1 });
                    matchedAny = true;
                  }
                }
                const sm = /stage\s+([A-Za-z0-9_.-]+)\s*[:=]\s*([0-9.]+)\s*ms/i.exec(line);
                if (sm) {
                  const ms = Number(sm[2]);
                  if (Number.isFinite(ms)) {
                    stages[sm[1]] = ms;
                    matchedAny = true;
                  }
                }
              }
              if (matchedAny) sources.push(rel);
            } catch {}
          }
        }
      };

      scanPerf(targetDir);

      const cost = renderCost(cuts);
      const perShot = (shots.length ? shots : [{ t: 0, name: "Shot 0" }]).map((s, i) => ({
        shotIndex: i,
        id: s.id ?? null,
        name: s.name ?? null,
        from: s.t,
        to: shots[i + 1]?.t ?? null,
        values: [],
      }));

      for (const s of samples) {
        cost.add(s.t, s.ms, s.samples);
        const idx = cuts.filter((c) => c <= s.t + 1e-9).length;
        const bucket = perShot[Math.min(idx, perShot.length - 1)];
        if (bucket) bucket.values.push(s.ms / s.samples);
      }

      const calcMedian = (vals) => {
        if (!vals.length) return null;
        const sorted = [...vals].sort((a, b) => a - b);
        return round6(sorted[Math.floor((sorted.length - 1) / 2)]);
      };
      const allPerSample = samples.map((s) => s.ms / s.samples).sort((a, b) => a - b);
      const medianFrameMs = calcMedian(allPerSample);
      const p95FrameMs = allPerSample.length
        ? round6(allPerSample[Math.min(allPerSample.length - 1, Math.floor(allPerSample.length * 0.95))])
        : null;
      const maxFrameMs = allPerSample.length ? round6(allPerSample.at(-1)) : null;

      const shotStats = perShot.map((b) => {
        const med = calcMedian(b.values);
        return {
          shotIndex: b.shotIndex,
          id: b.id,
          name: b.name,
          from: b.from,
          to: b.to,
          sampleCount: b.values.length,
          medianMs: med,
          maxMs: b.values.length ? round6(Math.max(...b.values)) : null,
          heavy: med !== null && med > params.heavyMs,
        };
      });

      const heavyStretches = shotStats.filter((s) => s.heavy);
      return {
        changed: [],
        result: {
          heavyThresholdMs: params.heavyMs,
          sampleCount: samples.length,
          medianFrameMs,
          p95FrameMs,
          maxFrameMs,
          costSummary: cost.line() || costLines.at(-1) || "",
          shots: shotStats,
          heavyStretches,
          stages,
          sources,
        },
      };
    },
  });

  registry.register({
    id: "jobs.list",
    namespace: "jobs",
    summary: "List active and recorded background render/voice jobs from Studio /api/activity and renders/**/job.json",
    effect: "read",
    params: {},
    async run(_params, ctx) {
      const [{ jobs: studioJobs }, diskJobs] = await Promise.all([
        fetchStudioJobs(ctx.projectDir, ctx.offline),
        Promise.resolve(discoverDiskJobs(ctx.projectDir)),
      ]);
      const merged = [
        ...studioJobs,
        ...diskJobs.map(({ absFile: _abs, ...rest }) => rest),
      ];
      const runningCount = merged.filter((j) => j.status === "running" && j.alive).length;
      return {
        changed: [],
        result: {
          count: merged.length,
          runningCount,
          jobs: merged,
        },
      };
    },
  });

  registry.register({
    id: "jobs.cancel",
    namespace: "jobs",
    summary: "Safely cancel a recorded film background job by key or jobId (verifies recorded PID and respects --dry-run)",
    effect: "write",
    params: {
      key: { type: "string" },
      jobId: { type: "string" },
      signal: { type: "string", enum: ["SIGTERM", "SIGINT", "SIGKILL"], default: "SIGTERM" },
    },
    async run(params, ctx) {
      if (!params.key && !params.jobId) {
        throw new UsageError("jobs.cancel requires key or jobId");
      }
      const [{ jobs: studioJobs, studioPort }, diskJobs] = await Promise.all([
        fetchStudioJobs(ctx.projectDir, ctx.offline),
        Promise.resolve(discoverDiskJobs(ctx.projectDir)),
      ]);
      const all = [...studioJobs, ...diskJobs];
      const match = all.find(
        (j) =>
          (params.key && j.key === params.key) ||
          (params.jobId && j.jobId === params.jobId),
      );
      if (!match) {
        throw new OpError(
          `No recorded film job found matching ${params.key ?? params.jobId}`,
          "NOT_FOUND",
        );
      }
      if (match.pid === process.pid || match.pid === process.ppid) {
        throw new OpError("Refusing to signal current or parent process PID", "UNSAFE_PID");
      }
      if (match.pid !== null && (!Number.isInteger(match.pid) || match.pid <= 1)) {
        throw new OpError(`Refusing to signal invalid PID ${match.pid}`, "UNSAFE_PID");
      }

      const alreadyFinished =
        match.status === "cancelled" || match.status === "exited" || !match.alive;
      if (alreadyFinished) {
        return {
          changed: [],
          result: {
            cancelled: false,
            alreadyExited: true,
            ...(ctx.dryRun ? { dryRun: true, wouldCancel: false } : {}),
            key: match.key,
            jobId: match.jobId,
            pid: match.pid,
            signal: params.signal,
          },
        };
      }

      if (ctx.dryRun) {
        return {
          changed: [],
          result: {
            cancelled: false,
            wouldCancel: true,
            dryRun: true,
            key: match.key,
            jobId: match.jobId,
            pid: match.pid,
            alive: match.alive,
            signal: params.signal,
          },
        };
      }

      let cancelled = false;
      let alreadyExited = false;
      if (match.pid !== null) {
        try {
          process.kill(match.pid, params.signal);
          cancelled = true;
        } catch (err) {
          if (err?.code === "ESRCH") {
            alreadyExited = true;
          } else {
            throw new OpError(`Failed to signal job PID ${match.pid}: ${err.message}`, "KILL_FAILED");
          }
        }
      }

      if (match.source === "disk" && match.absFile) {
        const verifiedPath = assertInsideDir(ctx.projectDir, match.absFile, "Job metadata");
        const prev = JSON.parse(stripBom(readFileSync(verifiedPath, "utf8")));
        atomicWriteJsonSync(
          verifiedPath,
          {
            ...prev,
            status: "cancelled",
            cancelledAt: new Date().toISOString(),
            cancelledSignal: params.signal,
          },
          { compact: false },
        );
      } else if (match.source === "studio" && studioPort) {
        await fetch(`http://127.0.0.1:${studioPort}/api/activity`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            say: `Cancelled job ${match.key}`,
            level: "warn",
            job: { key: match.key, end: true },
          }),
          signal: AbortSignal.timeout(800),
        }).catch(() => {});
      }

      return {
        changed: [],
        result: {
          cancelled,
          alreadyExited,
          key: match.key,
          jobId: match.jobId,
          pid: match.pid,
          signal: params.signal,
        },
      };
    },
  });
};
