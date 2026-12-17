import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { normalizationDelta, offsetGain, MIX_CEILING } from "../../app/sound/gain.ts";
import { syncPoint } from "../../app/sound/sync.ts";
import { SoundTimeline } from "../contract.ts";
import { openSound } from "../sound.mjs";
import { parseTimeValue } from "./args.mjs";
import {
  decodeAudioPcm,
  detectVoiceActivityEnvelope,
  findAudioSyncOffset,
  measureLoudnessLufs,
  planBeatRemix,
  thinKeyframes,
} from "./audio-dsp.mjs";

const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const assertSafeObjectKeys = (val, seen = new Set()) => {
  if (!val || typeof val !== "object" || seen.has(val)) return;
  seen.add(val);
  if (Array.isArray(val)) {
    for (const item of val) assertSafeObjectKeys(item, seen);
    return;
  }
  for (const key of Object.getOwnPropertyNames(val)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden parameter key "${key}"`);
    }
    assertSafeObjectKeys(val[key], seen);
  }
};

const isDryRunCtx = (params, ctx) => Boolean(params?.dryRun || ctx?.dryRun);

const resolveTimeSec = async (val, ctx, { allowNegative = false } = {}) => {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) throw new Error(`Invalid time value: ${val}`);
    if (!allowNegative && val < 0) throw new Error(`Time value cannot be negative: ${val}`);
    return val;
  }
  if (typeof ctx?.resolveTime === "function") {
    return await ctx.resolveTime(val, "scene", { allowNegative });
  }
  return parseTimeValue(val, { allowNegative });
};

const DEFAULT_ROLE_LUFS = {
  voice: -16,
  dialogue: -16,
  bgm: -24,
  music: -24,
  ambience: -28,
  sfx: -18,
  whoosh: -18,
  riser: -18,
  "pop-ui": -18,
  impact: -18,
  custom: -18,
};

const getClient = (ctx) => {
  if (ctx && typeof ctx.read === "function" && typeof ctx.write === "function") {
    return ctx;
  }
  const client = ctx?.client ?? ctx?.timeline;
  if (!client || typeof client.read !== "function" || typeof client.write !== "function") {
    throw new Error("TimelineClient is required in execution context");
  }
  return client;
};

const readProjectStudioConfig = (projectDir) => {
  if (!projectDir) return {};
  const pkgPath = join(projectDir, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const conf = pkg?.["live-studio"];
    return conf && typeof conf === "object" && !Array.isArray(conf) ? conf : {};
  } catch {
    return {};
  }
};

const openProjectSoundResolver = (ctx) => {
  if (typeof ctx?.resolveAudioPath === "function") return ctx.resolveAudioPath;
  const projectDir = ctx?.projectDir;
  if (!projectDir) return () => null;
  const conf = readProjectStudioConfig(projectDir);
  const soundTimeline = conf.soundTimeline ?? "src/timeline/audio.json";
  const sfxDir = conf.sfx ?? "sound/sfx";
  let soundObj = null;
  try {
    if (existsSync(join(projectDir, sfxDir))) {
      soundObj = openSound(projectDir, { ...conf, soundTimeline, sfx: sfxDir });
    }
  } catch {
    soundObj = null;
  }
  return (nameOrPath) => {
    if (!nameOrPath || typeof nameOrPath !== "string") return null;
    if (soundObj) {
      const resolved = soundObj.fileOf(nameOrPath);
      if (resolved) return resolved;
    }
    const candidates = [
      resolve(projectDir, nameOrPath),
      join(projectDir, sfxDir, `${nameOrPath}.wav`),
      join(projectDir, sfxDir, `${nameOrPath}.ogg`),
      join(projectDir, sfxDir, nameOrPath),
    ];
    if (nameOrPath === "narration") {
      candidates.unshift(join(projectDir, "assets/public/agent/full_voice.wav"));
    }
    return candidates.find((p) => existsSync(p)) ?? null;
  };
};

const readSoundDoc = async (ctx) => {
  const client = getClient(ctx);
  const res = await client.read("sound");
  const raw = res?.data;
  const doc =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? structuredClone(raw)
      : { beds: [], sfx: [] };
  if (!Array.isArray(doc.beds)) doc.beds = [];
  if (!Array.isArray(doc.sfx)) doc.sfx = [];
  return { version: res?.version ?? null, doc };
};

const validateSoundDoc = (doc) => {
  const parsed = SoundTimeline.safeParse(doc);
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((iss) => `${iss.path.join(".") || "root"}: ${iss.message}`)
      .join("; ");
    throw new Error(`Invalid audio timeline: ${msg}`);
  }
};

const commitSoundDoc = async (ctx, version, nextDoc, params = {}) => {
  validateSoundDoc(nextDoc);
  if (params?.dryRun) {
    return {
      ok: true,
      dryRun: true,
      version,
      data: nextDoc,
    };
  }
  const client = getClient(ctx);
  const res = await client.write("sound", version, nextDoc, {
    dryRun: Boolean(ctx?.dryRun),
    diff: Boolean(params?.diff ?? ctx?.wantDiff),
  });
  return res;
};

const collectExistingIds = (doc) => {
  const ids = new Set();
  for (const list of ["beds", "sfx"]) {
    for (const item of doc[list] ?? []) {
      if (typeof item?.id === "string" && item.id) ids.add(item.id);
    }
  }
  return ids;
};

const allocClipId = (usedIds, prefix) => {
  let n = 1;
  while (usedIds.has(`${prefix}-${n}`)) n++;
  const id = `${prefix}-${n}`;
  usedIds.add(id);
  return id;
};

const generateClipId = (doc, prefix) => allocClipId(collectExistingIds(doc), prefix);

const hasClipSelector = (params) =>
  Boolean(
    params?.id ||
      params?.clip ||
      (params?.list !== undefined && params?.index !== undefined),
  );

const extractDialogueClipRegions = (clip, list, audioFile, { sensitivity, minOnS, bridgeS }) => {
  const [s, e] = clipSpan(clip, list);
  const clipDur = e - s;
  if (!(clipDur > 0)) return [];
  if (!audioFile) return [[s, e]];
  const rate = Number.isFinite(clip.rate) && clip.rate > 0 ? clip.rate : 1;
  const srcStart = Math.max(0, clip.start ?? 0);
  const srcEnd = srcStart + clipDur * rate;
  const env = detectVoiceActivityEnvelope(audioFile, {
    sensitivity,
    minOnS,
    bridgeS,
    clipFrom: 0,
    clipTo: 0,
  });
  const out = [];
  for (const [a, b] of env.regions) {
    const ca = Math.max(srcStart, a);
    const cb = Math.min(srcEnd, b);
    if (cb <= ca) continue;
    if (clip.reverse) {
      out.push([round4(s + (srcEnd - cb) / rate), round4(s + (srcEnd - ca) / rate)]);
    } else {
      out.push([round4(s + (ca - srcStart) / rate), round4(s + (cb - srcStart) / rate)]);
    }
  }
  return out;
};

const generateTrackId = (doc) => {
  const used = new Set((doc.tracks ?? []).map((t) => t.id));
  let n = 1;
  while (used.has(`t${n}`)) n++;
  return `t${n}`;
};

const findTrack = (doc, idOrName) => {
  const tracks = doc.tracks ?? [];
  const byId = tracks.find((t) => t.id === idOrName);
  if (byId) return byId;
  const byName = tracks.filter((t) => t.name === idOrName);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(`Ambiguous track name "${idOrName}": use track id (${byName.map((t) => t.id).join(", ")})`);
  }
  return null;
};

const clipSpan = (clip, list) => {
  if (list === "beds") return [clip.from, clip.to];
  const start = clip.at;
  const len = Number.isFinite(clip.length) && clip.length > 0 ? clip.length : 1;
  return [start, start + len];
};

const findClipRef = (doc, params) => {
  const rawId = params?.id ?? params?.clip;
  if (typeof rawId === "string" && rawId) {
    const colonIdx = rawId.indexOf(":");
    if (colonIdx > 0) {
      const prefix = rawId.slice(0, colonIdx);
      const rest = rawId.slice(colonIdx + 1);
      if (prefix === "beds" || prefix === "sfx") {
        const idx = doc[prefix].findIndex((c) => c?.id === rest);
        if (idx >= 0) return { list: prefix, index: idx, clip: doc[prefix][idx] };
        const num = Number(rest);
        if (Number.isInteger(num) && num >= 0 && num < doc[prefix].length) {
          return { list: prefix, index: num, clip: doc[prefix][num] };
        }
      }
    }
    for (const list of ["beds", "sfx"]) {
      const idx = doc[list].findIndex((c) => c?.id === rawId);
      if (idx >= 0) return { list, index: idx, clip: doc[list][idx] };
    }
    const byName = [];
    for (const list of ["beds", "sfx"]) {
      doc[list].forEach((c, index) => {
        if (c?.name === rawId) byName.push({ list, index, clip: c });
      });
    }
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) {
      throw new Error(
        `Multiple clips named "${rawId}"; specify exact id or list+index`,
      );
    }
    throw new Error(`Clip not found: "${rawId}"`);
  }

  const list = params?.list;
  const index = params?.index;
  if ((list === "beds" || list === "sfx") && Number.isInteger(index)) {
    if (index < 0 || index >= doc[list].length) {
      throw new Error(`Clip index ${index} out of bounds for ${list} (length ${doc[list].length})`);
    }
    return { list, index, clip: doc[list][index] };
  }
  throw new Error('Clip selector required ("id", "clip", or "list" + "index")');
};

const resolveVoiceMapPath = (ctx, explicitPath) => {
  if (explicitPath) {
    return resolve(ctx?.projectDir ?? process.cwd(), explicitPath);
  }
  if (!ctx?.projectDir) return null;
  const p = join(ctx.projectDir, "renders/live/voice_map.json");
  return existsSync(p) ? p : null;
};

const normalizeWordToken = (w) =>
  String(w ?? "")
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const extractWordsFromVoiceMap = (voiceMap) => {
  const words = [];
  if (Array.isArray(voiceMap?.lines)) {
    for (const line of voiceMap.lines) {
      if (Array.isArray(line?.words)) {
        for (const w of line.words) words.push(w);
      }
    }
  }
  if (words.length === 0 && Array.isArray(voiceMap?.words)) {
    for (const w of voiceMap.words) words.push(w);
  }
  return words.filter((w) => w && typeof w.w === "string" && Number.isFinite(w.s) && Number.isFinite(w.e));
};

const computeClipGainOffset = (clip, targetLufs, audioFile, ceiling) => {
  const isBed = Object.hasOwn(clip, "from");
  const clipDur = isBed ? clip.to - clip.from : clip.length;
  const measured = measureLoudnessLufs(audioFile, {
    start: clip.start ?? 0,
    duration: Number.isFinite(clipDur) && clipDur > 0 ? clipDur : undefined,
  });
  if (measured.integratedLufs === null) {
    return {
      skipped: true,
      reason: "integrated loudness unavailable (below EBU gate)",
      measured,
    };
  }
  const effectiveMeasured = measured.integratedLufs + (clip.gain ?? 0);
  const effectivePeak = measured.truePeakDbTp + (clip.gain ?? 0);
  const delta = normalizationDelta(effectiveMeasured, targetLufs, effectivePeak, ceiling);
  if (delta === null) {
    return { skipped: true, reason: "non-finite loudness measurement", measured };
  }
  return {
    skipped: false,
    delta: round3(delta),
    measured,
    previousGain: clip.gain ?? 0,
    newGain: round3((clip.gain ?? 0) + delta),
  };
};

const inferClipRoleForAutoMatch = (doc, clip, list) => {
  if (clip.dialogue || (doc.narration && clip.name === doc.narration)) return "voice";
  if (clip.track) {
    const tr = (doc.tracks ?? []).find((t) => t.id === clip.track);
    if (tr?.role) return tr.role;
  }
  return list === "beds" ? "bgm" : "sfx";
};

const hasTimelineClient = (ctx) => {
  const hasOverlay = ctx && typeof ctx.read === "function" && typeof ctx.write === "function";
  const client = ctx?.client ?? ctx?.timeline;
  return hasOverlay ||
    (client && typeof client.read === "function" && typeof client.write === "function")
    ? { ok: true }
    : { ok: false, reason: "TimelineClient not available in context" };
};

export const registerAudioCommands = (registry) => {
  registry.register({
    id: "audio.inspect",
    namespace: "audio",
    summary: "Inspect audio tracks, beds, sfx, voice/mix settings, and reverb spaces",
    effect: "read",
    params: {
      track: { type: "string", required: false, description: "Filter clips by track id or name" },
      list: { type: "string", required: false, description: "Filter by beds or sfx" },
      id: { type: "string", required: false, description: "Filter to a specific clip id" },
      from: { type: "time", required: false, description: "Range start (seconds or timecode)" },
      to: { type: "time", required: false, description: "Range end (seconds or timecode)" },
      search: { type: "string", required: false, description: "Filter by clip name or id substring" },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      let trackIdFilter = params?.track;
      if (trackIdFilter) {
        const found = findTrack(doc, trackIdFilter);
        if (found) trackIdFilter = found.id;
      }
      const from = params?.from !== undefined ? await resolveTimeSec(params.from, ctx) : -Infinity;
      const to = params?.to !== undefined ? await resolveTimeSec(params.to, ctx) : Infinity;
      const query = typeof params?.search === "string" ? params.search.toLowerCase() : null;

      const filterList = (listName) => {
        if (params?.list && params.list !== listName) return [];
        return (doc[listName] ?? [])
          .map((clip, index) => ({ ...clip, _index: index }))
          .filter((clip) => {
            if (params?.id && clip.id !== params.id) return false;
            if (trackIdFilter && clip.track !== trackIdFilter) return false;
            const [s, e] = clipSpan(clip, listName);
            if (e < from || s > to) return false;
            if (query) {
              const hay = `${clip.id ?? ""} ${clip.name ?? ""}`.toLowerCase();
              if (!hay.includes(query)) return false;
            }
            return true;
          });
      };

      const beds = filterList("beds");
      const sfx = filterList("sfx");
      const tracks = trackIdFilter
        ? (doc.tracks ?? []).filter((t) => t.id === trackIdFilter)
        : (doc.tracks ?? []);

      return {
        changed: [],
        result: {
          version,
          mix: {
            ...(doc.narration !== undefined && { narration: doc.narration }),
            ...(doc.voice !== undefined && { voice: doc.voice }),
            ...(doc.voiceGain !== undefined && { voiceGain: doc.voiceGain }),
            ...(doc.lufs !== undefined && { lufs: doc.lufs }),
            ...(doc.drive !== undefined && { drive: doc.drive }),
            ...(doc.reverb !== undefined && { reverb: doc.reverb }),
          },
          tracks,
          beds,
          sfx,
          spaces: doc.spaces ?? [],
          counts: {
            tracks: tracks.length,
            beds: beds.length,
            sfx: sfx.length,
            totalClips: beds.length + sfx.length,
            spaces: (doc.spaces ?? []).length,
          },
        },
      };
    },
  });

  registry.register({
    id: "audio.track.add",
    namespace: "audio",
    summary: "Add an audio track to audio.json",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      name: { type: "string", required: false },
      role: { type: "string", required: false },
      gain: { type: "number", required: false },
      mute: { type: "boolean", required: false },
      solo: { type: "boolean", required: false },
      pan: { type: "number", required: false },
      filters: { type: "array", required: false },
      color: { type: "string", required: false },
      lock: { type: "boolean", required: false },
      at: { type: "number", required: false },
      extra: { type: "object", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      if (!Array.isArray(doc.tracks)) doc.tracks = [];
      const id = params?.id ?? generateTrackId(doc);
      if (doc.tracks.some((t) => t.id === id)) {
        throw new Error(`Track id "${id}" already exists`);
      }
      if (params?.extra) assertSafeObjectKeys(params.extra);
      const name = params?.name ?? params?.role ?? id;
      const track = {
        ...params?.extra,
        id,
        name: String(name),
        ...(params?.role !== undefined && { role: params.role }),
        ...(params?.gain !== undefined && { gain: Number(params.gain) }),
        ...(params?.mute !== undefined && { mute: Boolean(params.mute) }),
        ...(params?.solo !== undefined && { solo: Boolean(params.solo) }),
        ...(params?.pan !== undefined && { pan: Number(params.pan) }),
        ...(params?.filters !== undefined && { filters: params.filters }),
        ...(params?.color !== undefined && { color: params.color }),
        ...(params?.lock !== undefined && { lock: Boolean(params.lock) }),
      };
      if (Number.isInteger(params?.at) && params.at >= 0 && params.at <= doc.tracks.length) {
        doc.tracks.splice(params.at, 0, track);
      } else {
        doc.tracks.push(track);
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: { track, version: writeRes?.version ?? version, dryRun },
      };
    },
  });

  registry.register({
    id: "audio.track.edit",
    namespace: "audio",
    summary: "Edit an existing audio track (name, role, gain, mute, solo, pan, filters, color, lock)",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      track: { type: "string", required: false },
      name: { type: "string", required: false },
      role: { type: ["string", "null"], required: false },
      gain: { type: ["number", "null"], required: false },
      mute: { type: ["boolean", "null"], required: false },
      solo: { type: ["boolean", "null"], required: false },
      pan: { type: ["number", "null"], required: false },
      filters: { type: ["array", "null"], required: false },
      color: { type: ["string", "null"], required: false },
      lock: { type: ["boolean", "null"], required: false },
      extra: { type: "object", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const targetKey = params?.id ?? params?.track;
      if (!targetKey) throw new Error('audio.track.edit requires "id"');
      const track = findTrack(doc, targetKey);
      if (!track) throw new Error(`Track not found: "${targetKey}"`);
      for (const field of ["name", "role", "gain", "mute", "solo", "pan", "filters", "color", "lock"]) {
        if (params[field] !== undefined) {
          if (params[field] === null) delete track[field];
          else track[field] = params[field];
        }
      }
      if (params?.extra) {
        assertSafeObjectKeys(params.extra);
        for (const [k, v] of Object.entries(params.extra)) {
          if (k === "id") continue;
          if (v === null) delete track[k];
          else if (v !== undefined) track[k] = v;
        }
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: { track, version: writeRes?.version ?? version, dryRun },
      };
    },
  });

  registry.register({
    id: "audio.track.remove",
    namespace: "audio",
    summary: "Remove an audio track (with optional clip reassignment or force clear)",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      track: { type: "string", required: false },
      reassignTo: { type: "string", required: false },
      force: { type: "boolean", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const targetKey = params?.id ?? params?.track;
      if (!targetKey) throw new Error('audio.track.remove requires "id"');
      const track = findTrack(doc, targetKey);
      if (!track) throw new Error(`Track not found: "${targetKey}"`);
      if (params?.reassignTo && !findTrack(doc, params.reassignTo)) {
        throw new Error(`Reassign target track not found: "${params.reassignTo}"`);
      }

      const reassigned = [];
      for (const list of ["beds", "sfx"]) {
        for (const clip of doc[list]) {
          if (clip.track === track.id) {
            if (params?.reassignTo) {
              clip.track = findTrack(doc, params.reassignTo).id;
              reassigned.push(clip.id ?? clip.name);
            } else if (params?.force) {
              delete clip.track;
              reassigned.push(clip.id ?? clip.name);
            } else {
              throw new Error(
                `Track "${track.id}" still has clips (e.g. "${clip.id ?? clip.name}"); pass reassignTo or force=true`,
              );
            }
          }
        }
      }
      doc.tracks = (doc.tracks ?? []).filter((t) => t.id !== track.id);
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          removed: track.id,
          reassignedCount: reassigned.length,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.add",
    namespace: "audio",
    summary: "Add a bed or sfx clip to audio.json",
    effect: "write",
    allowUnknownParams: true,
    params: {
      list: { type: "string", required: false, description: "beds or sfx" },
      name: { type: "string", required: true },
      id: { type: "string", required: false },
      from: { type: "time", required: false },
      to: { type: "time", required: false },
      at: { type: "time", required: false },
      length: { type: "number", required: false },
      start: { type: "number", required: false },
      gain: { type: "number", required: false },
      fadeIn: { type: "number", required: false },
      fadeOut: { type: "number", required: false },
      track: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeObjectKeys(params);
      const { version, doc } = await readSoundDoc(ctx);
      if (!params?.name) throw new Error('audio.clip.add requires "name"');
      const inferredList =
        params?.list ??
        (params?.from !== undefined || params?.to !== undefined ? "beds" : "sfx");
      if (inferredList !== "beds" && inferredList !== "sfx") {
        throw new Error(`Invalid list "${inferredList}": expected "beds" or "sfx"`);
      }

      const id = params?.id ?? generateClipId(doc, inferredList === "beds" ? "bed" : "sfx");
      if (collectExistingIds(doc).has(id)) {
        throw new Error(`Clip id "${id}" already exists`);
      }

      const reserved = new Set(["list", "dryRun", "diff"]);
      const clip = { id, name: params.name, gain: params?.gain ?? 0 };
      if (inferredList === "beds") {
        const from = params?.from !== undefined ? await resolveTimeSec(params.from, ctx) : 0;
        const to =
          params?.to !== undefined
            ? await resolveTimeSec(params.to, ctx)
            : from + (params?.length ?? 5);
        clip.from = round3(from);
        clip.to = round3(to);
        clip.fadeIn = Number(params?.fadeIn ?? 0);
        clip.fadeOut = Number(params?.fadeOut ?? 0);
      } else {
        const rawAt = params?.at ?? params?.from;
        clip.at = round3(rawAt !== undefined ? await resolveTimeSec(rawAt, ctx) : 0);
        if (params?.length !== undefined) clip.length = round3(Number(params.length));
        if (params?.fadeIn !== undefined) clip.fadeIn = Number(params.fadeIn);
        if (params?.fadeOut !== undefined) clip.fadeOut = Number(params.fadeOut);
      }

      for (const [k, v] of Object.entries(params ?? {})) {
        if (reserved.has(k) || k in clip || v === undefined) continue;
        if (inferredList === "beds" && (k === "at" || k === "length")) continue;
        if (inferredList === "sfx" && (k === "from" || k === "to")) continue;
        clip[k] = v;
      }

      doc[inferredList].push(clip);
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: inferredList,
          clip,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.edit",
    namespace: "audio",
    summary: "Edit fields on an existing audio clip while preserving custom fields",
    effect: "write",
    allowUnknownParams: true,
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      assertSafeObjectKeys(params);
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const skip = new Set(["id", "clip", "list", "index", "dryRun", "diff"]);
      for (const [k, v] of Object.entries(params ?? {})) {
        if (skip.has(k) || v === undefined) continue;
        if (v === null) delete ref.clip[k];
        else if ((k === "from" || k === "to" || k === "at") && v !== null) {
          ref.clip[k] = round3(await resolveTimeSec(v, ctx));
        } else {
          ref.clip[k] = v;
        }
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: ref.list,
          clip: ref.clip,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.move",
    namespace: "audio",
    summary: "Move an audio clip in time or onto another track",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      to: { type: "time", required: false },
      at: { type: "time", required: false },
      delta: { type: "time", required: false },
      track: { type: ["string", "null"], required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const clip = ref.clip;
      const curStart = ref.list === "beds" ? clip.from : clip.at;
      let nextStart = curStart;
      if (params?.at !== undefined || params?.to !== undefined) {
        nextStart = await resolveTimeSec(params.at ?? params.to, ctx);
      } else if (params?.delta !== undefined) {
        nextStart = curStart + (await resolveTimeSec(params.delta, ctx, { allowNegative: true }));
      }
      if (!Number.isFinite(nextStart) || nextStart < 0) {
        throw new Error(`Invalid target start time: ${nextStart}`);
      }
      nextStart = round3(nextStart);
      if (ref.list === "beds") {
        const dur = clip.to - clip.from;
        clip.from = nextStart;
        clip.to = round3(nextStart + dur);
      } else {
        clip.at = nextStart;
      }
      if (params?.track !== undefined) {
        if (params.track === null) delete clip.track;
        else clip.track = params.track;
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: ref.list,
          clip,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.trim",
    namespace: "audio",
    summary: "Trim a clip's start/end boundaries, updating source offset and gainKeys",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      from: { type: "time", required: false },
      to: { type: "time", required: false },
      at: { type: "time", required: false },
      length: { type: "number", required: false },
      deltaIn: { type: "number", required: false },
      deltaOut: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const clip = ref.clip;
      const rate = Number.isFinite(clip.rate) ? clip.rate : 1;

      if (ref.list === "beds") {
        const oldFrom = clip.from;
        const oldTo = clip.to;
        const nextFrom =
          params?.from !== undefined
            ? await resolveTimeSec(params.from, ctx)
            : params?.deltaIn !== undefined
              ? oldFrom + Number(params.deltaIn)
              : oldFrom;
        const nextTo =
          params?.to !== undefined
            ? await resolveTimeSec(params.to, ctx)
            : params?.length !== undefined
              ? nextFrom + Number(params.length)
              : params?.deltaOut !== undefined
                ? oldTo + Number(params.deltaOut)
                : oldTo;
        if (!(nextTo > nextFrom) || nextFrom < 0) {
          throw new Error(`Invalid bed trim range [${nextFrom}, ${nextTo}]`);
        }
        const leftShift = nextFrom - oldFrom;
        if (leftShift !== 0) {
          clip.start = round3(Math.max(0, (clip.start ?? 0) + leftShift * rate));
          if (Array.isArray(clip.gainKeys)) {
            const newDur = nextTo - nextFrom;
            clip.gainKeys = clip.gainKeys
              .map((k) => ({ ...k, t: round4(k.t - leftShift) }))
              .filter((k) => k.t >= 0 && k.t <= newDur);
            if (clip.gainKeys.length === 0) delete clip.gainKeys;
          }
        } else if (Array.isArray(clip.gainKeys)) {
          const newDur = nextTo - nextFrom;
          clip.gainKeys = clip.gainKeys.filter((k) => k.t <= newDur);
          if (clip.gainKeys.length === 0) delete clip.gainKeys;
        }
        clip.from = round3(nextFrom);
        clip.to = round3(nextTo);
      } else {
        const oldAt = clip.at;
        const nextAt =
          params?.at !== undefined
            ? await resolveTimeSec(params.at, ctx)
            : params?.deltaIn !== undefined
              ? oldAt + Number(params.deltaIn)
              : oldAt;
        const leftShift = nextAt - oldAt;
        if (leftShift !== 0) {
          clip.start = round3(Math.max(0, (clip.start ?? 0) + leftShift * rate));
          if (clip.length !== undefined && params?.length === undefined) {
            clip.length = round3(Math.max(0.01, clip.length - leftShift));
          }
          if (Array.isArray(clip.gainKeys)) {
            clip.gainKeys = clip.gainKeys
              .map((k) => ({ ...k, t: round4(k.t - leftShift) }))
              .filter((k) => k.t >= 0 && (clip.length === undefined || k.t <= clip.length));
            if (clip.gainKeys.length === 0) delete clip.gainKeys;
          }
        }
        clip.at = round3(Math.max(0, nextAt));
        if (params?.length !== undefined) {
          clip.length = round3(Number(params.length));
        } else if (params?.deltaOut !== undefined && clip.length !== undefined) {
          clip.length = round3(Math.max(0.01, clip.length + Number(params.deltaOut)));
        }
      }

      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: ref.list,
          clip,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.split",
    namespace: "audio",
    summary: "Split an audio clip at a timeline timestamp into two contiguous clips",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      at: { type: "time", required: true },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const splitAt = await resolveTimeSec(params?.at, ctx);
      const [start, end] = clipSpan(ref.clip, ref.list);
      if (!Number.isFinite(splitAt) || splitAt <= start || splitAt >= end) {
        throw new Error(`Split time ${splitAt} must be strictly inside clip span (${start}, ${end})`);
      }

      const leftDur = round3(splitAt - start);
      const rightDur = round3(end - splitAt);
      const rate = Number.isFinite(ref.clip.rate) ? ref.clip.rate : 1;
      const right = structuredClone(ref.clip);
      right.id = generateClipId(doc, ref.list === "beds" ? "bed" : "sfx");
      right.start = round3((ref.clip.start ?? 0) + leftDur * rate);

      if (ref.list === "beds") {
        ref.clip.to = round3(splitAt);
        right.from = round3(splitAt);
        right.to = round3(end);
      } else {
        ref.clip.length = leftDur;
        right.at = round3(splitAt);
        right.length = rightDur;
      }

      if (Array.isArray(ref.clip.gainKeys)) {
        const origKeys = ref.clip.gainKeys;
        const leftKeys = origKeys.filter((k) => k.t <= leftDur);
        const rightKeys = origKeys
          .filter((k) => k.t >= leftDur)
          .map((k) => ({ ...k, t: round4(k.t - leftDur) }));
        if (leftKeys.length) ref.clip.gainKeys = leftKeys;
        else delete ref.clip.gainKeys;
        if (rightKeys.length) right.gainKeys = rightKeys;
        else delete right.gainKeys;
      }

      doc[ref.list].splice(ref.index + 1, 0, right);
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: ref.list,
          left: ref.clip,
          right,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.clip.remove",
    namespace: "audio",
    summary: "Remove a bed or sfx clip from audio.json",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const [removed] = doc[ref.list].splice(ref.index, 1);
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          list: ref.list,
          removed,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.mix.set",
    namespace: "audio",
    summary: "Update master mix settings (lufs, drive, voiceGain, voice, narration)",
    effect: "write",
    params: {
      lufs: { type: ["number", "null"], required: false },
      drive: { type: ["number", "null"], required: false },
      voiceGain: { type: ["number", "null"], required: false },
      voice: { type: ["boolean", "null"], required: false },
      narration: { type: ["string", "null"], required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      for (const field of ["lufs", "drive", "voiceGain", "voice", "narration"]) {
        if (params?.[field] !== undefined) {
          if (params[field] === null) delete doc[field];
          else doc[field] = params[field];
        }
      }
      const dryRun = isDryRunCtx(params, ctx);
      const warnings = [];
      if (
        params?.voiceGain !== undefined &&
        params.voiceGain !== null &&
        typeof doc.narration === "string" &&
        doc.narration.trim()
      ) {
        warnings.push(
          `voiceGain is ignored while narration "${doc.narration}" is active; adjust the narration clip gain or track gain instead`,
        );
      }
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          mix: {
            narration: doc.narration,
            voice: doc.voice,
            voiceGain: doc.voiceGain,
            lufs: doc.lufs,
            drive: doc.drive,
          },
          ...(warnings.length ? { warnings } : {}),
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.reverb.set",
    namespace: "audio",
    summary: "Set or clear global reverb or clip-level reverb",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      space: { type: ["string", "null"], required: false },
      wet: { type: "number", required: false },
      preDelayMs: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const clipRef = hasClipSelector(params) ? findClipRef(doc, params) : null;
      const target = clipRef ? clipRef.clip : doc;
      if (params?.space === null) {
        delete target.reverb;
      } else {
        const nextSpace = params?.space ?? target.reverb?.space;
        if (!nextSpace) {
          throw new Error('audio.reverb.set requires "space" (relative IR path) or space=null to clear');
        }
        target.reverb = {
          ...target.reverb,
          space: nextSpace,
          ...(params?.wet !== undefined && { wet: Number(params.wet) }),
          ...(params?.preDelayMs !== undefined && { preDelayMs: Number(params.preDelayMs) }),
        };
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          target: clipRef ? (clipRef.clip.id ?? `${clipRef.list}:${clipRef.index}`) : "global",
          reverb: target.reverb ?? null,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.space.add",
    namespace: "audio",
    summary: "Add a timed reverb space span to audio.json spaces[]",
    effect: "write",
    params: {
      from: { type: "time", required: true },
      to: { type: "time", required: false },
      space: { type: "string", required: true },
      wet: { type: "number", required: false },
      preDelayMs: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      if (!Array.isArray(doc.spaces)) doc.spaces = [];
      const from = round3(await resolveTimeSec(params?.from ?? 0, ctx));
      const entry = {
        from,
        ...(params?.to !== undefined && { to: round3(await resolveTimeSec(params.to, ctx)) }),
        space: params?.space,
        ...(params?.wet !== undefined && { wet: Number(params.wet) }),
        ...(params?.preDelayMs !== undefined && { preDelayMs: Number(params.preDelayMs) }),
      };
      doc.spaces.push(entry);
      doc.spaces.sort((a, b) => a.from - b.from);
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          space: entry,
          spaces: doc.spaces,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.space.remove",
    namespace: "audio",
    summary: "Remove a timed reverb space span from audio.json spaces[]",
    effect: "write",
    params: {
      index: { type: "number", required: false },
      from: { type: "time", required: false },
      space: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const spaces = doc.spaces ?? [];
      let idx = -1;
      if (Number.isInteger(params?.index)) {
        idx = params.index;
      } else if (params?.from !== undefined) {
        const targetFrom = await resolveTimeSec(params.from, ctx);
        idx = spaces.findIndex((s) => Math.abs(s.from - targetFrom) < 1e-3);
      } else if (params?.space) {
        idx = spaces.findIndex((s) => s.space === params.space);
      }
      if (idx < 0 || idx >= spaces.length) {
        throw new Error("Matching reverb space entry not found");
      }
      const [removed] = spaces.splice(idx, 1);
      if (spaces.length === 0) delete doc.spaces;
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          removed,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.gainKeys.set",
    namespace: "audio",
    summary: "Set or upsert clip gainKeys automation points",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      keys: { type: "array", required: false },
      t: { type: "time", required: false },
      gain: { type: "number", required: false },
      replace: { type: "boolean", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      if (Array.isArray(params?.keys)) {
        const nextKeys = params.keys
          .map((k) => ({ t: round4(Number(k.t)), gain: Number(k.gain) }))
          .sort((a, b) => a.t - b.t);
        if (params?.replace === false && Array.isArray(ref.clip.gainKeys)) {
          const merged = [...ref.clip.gainKeys];
          for (const k of nextKeys) {
            const hit = merged.find((m) => Math.abs(m.t - k.t) < 1e-4);
            if (hit) hit.gain = k.gain;
            else merged.push(k);
          }
          merged.sort((a, b) => a.t - b.t);
          ref.clip.gainKeys = merged;
        } else {
          ref.clip.gainKeys = nextKeys;
        }
      } else if (params?.t !== undefined && params?.gain !== undefined) {
        const t = round4(await resolveTimeSec(params.t, ctx, { allowNegative: true }));
        const gain = Number(params.gain);
        const list = Array.isArray(ref.clip.gainKeys) ? [...ref.clip.gainKeys] : [];
        const hit = list.find((k) => Math.abs(k.t - t) < 1e-4);
        if (hit) hit.gain = gain;
        else list.push({ t, gain });
        list.sort((a, b) => a.t - b.t);
        ref.clip.gainKeys = list;
      } else {
        throw new Error('audio.gainKeys.set requires "keys" array or "t" + "gain"');
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          id: ref.clip.id,
          gainKeys: ref.clip.gainKeys,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.gainKeys.thin",
    namespace: "audio",
    summary: "Thin redundant collinear keyframes from a clip's gainKeys",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      minTimeS: { type: "number", required: false },
      minDelta: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const beforeCount = ref.clip.gainKeys?.length ?? 0;
      if (beforeCount > 0) {
        ref.clip.gainKeys = thinKeyframes(ref.clip.gainKeys, {
          minTimeS: params?.minTimeS ?? 0.05,
          minDelta: params?.minDelta ?? 0.25,
        });
      }
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          id: ref.clip.id,
          beforeCount,
          afterCount: ref.clip.gainKeys?.length ?? 0,
          gainKeys: ref.clip.gainKeys ?? [],
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.gainKeys.clear",
    namespace: "audio",
    summary: "Clear all gainKeys volume automation on a clip",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const cleared = ref.clip.gainKeys?.length ?? 0;
      delete ref.clip.gainKeys;
      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          id: ref.clip.id,
          cleared,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.duck",
    namespace: "audio",
    summary: "Auto-generate editable ducking gainKeys on music/bed clips under dialogue or voice_map",
    effect: "write",
    params: {
      id: { type: "string", required: false, description: "Target bed/sfx clip id" },
      clip: { type: "string", required: false },
      targets: { type: "array", required: false, description: "Multiple target clip ids" },
      against: { type: "string", required: false, description: "voice_map.json, wav path, or dialogue clip id" },
      intervals: { type: "array", required: false, description: "Explicit [[start, end], ...] timeline intervals" },
      reduceDb: { type: "number", required: false, description: "Ducking depth in dB (default 12)" },
      fadeS: { type: "number", required: false, description: "Ramp fade duration in seconds (default 0.3)" },
      fadeDownS: { type: "number", required: false },
      fadeUpS: { type: "number", required: false },
      sensitivity: { type: "number", required: false, description: "VAD sensitivity 0..10 (default 5)" },
      minOnS: { type: "number", required: false },
      bridgeS: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const resolveAudio = openProjectSoundResolver(ctx);

      const targetIds = Array.isArray(params?.targets)
        ? params.targets
        : params?.id || params?.clip
          ? [params.id ?? params.clip]
          : null;

      const targets = [];
      if (targetIds) {
        for (const tid of targetIds) targets.push(findClipRef(doc, { id: tid }));
      } else {
        doc.beds.forEach((clip, index) => {
          if (!clip.dialogue && clip.name !== doc.narration) {
            targets.push({ list: "beds", index, clip });
          }
        });
      }
      if (targets.length === 0) {
        throw new Error("No target clips found to duck");
      }

      const sensitivity = params?.sensitivity ?? 5;
      const minOnS = params?.minOnS ?? 0.1;
      const bridgeS = params?.bridgeS ?? 0.25;
      const reduceDb = params?.reduceDb ?? 12;
      const fadeS = params?.fadeS ?? 0.3;

      let triggerSource;
      if (Array.isArray(params?.intervals)) {
        triggerSource = params.intervals;
      } else if (typeof params?.against === "string" && params.against.trim()) {
        const candidatePath = resolve(ctx?.projectDir ?? process.cwd(), params.against);
        if (existsSync(candidatePath)) {
          triggerSource = candidatePath;
        } else {
          const trgRef = findClipRef(doc, { id: params.against });
          const audioFile = resolveAudio(trgRef.clip.name);
          triggerSource = extractDialogueClipRegions(trgRef.clip, trgRef.list, audioFile, {
            sensitivity,
            minOnS,
            bridgeS,
          });
        }
      } else {
        const dialogueClips = [];
        for (const list of ["beds", "sfx"]) {
          for (const clip of doc[list]) {
            if (clip.dialogue || (doc.narration && clip.name === doc.narration)) {
              dialogueClips.push({ list, clip });
            }
          }
        }
        const voiceMapPath = resolveVoiceMapPath(ctx);
        if (voiceMapPath) {
          triggerSource = voiceMapPath;
        } else if (dialogueClips.length > 0) {
          const allRegions = [];
          for (const d of dialogueClips) {
            const audioFile = resolveAudio(d.clip.name);
            for (const reg of extractDialogueClipRegions(d.clip, d.list, audioFile, {
              sensitivity,
              minOnS,
              bridgeS,
            })) {
              allRegions.push(reg);
            }
          }
          triggerSource = allRegions;
        } else {
          const narrationFile = resolveAudio(doc.narration ?? "narration");
          if (!narrationFile) {
            throw new Error(
              "No dialogue source found for ducking (checked voice_map.json, dialogue clips, and narration audio)",
            );
          }
          triggerSource = narrationFile;
        }
      }

      const detected = detectVoiceActivityEnvelope(triggerSource, {
        sensitivity,
        minOnS,
        bridgeS,
        clipFrom: 0,
        clipTo: 0,
      });

      const updatedClips = [];
      for (const ref of targets) {
        const [clipStart, clipEnd] = clipSpan(ref.clip, ref.list);
        const clipDur = round4(clipEnd - clipStart);
        const relativeRegions = detected.regions
          .map(([a, b]) => [a - clipStart, b - clipStart])
          .filter(([a, b]) => b > 0 && a < clipDur);

        const duckRes = detectVoiceActivityEnvelope(relativeRegions, {
          clipFrom: 0,
          clipTo: clipDur,
          baseGainDb: ref.clip.gain ?? 0,
          reduceDb,
          fadeS,
          fadeDownS: params?.fadeDownS,
          fadeUpS: params?.fadeUpS,
          thin: true,
        });

        if (duckRes.gainKeys.length > 0) {
          ref.clip.gainKeys = duckRes.gainKeys;
        } else {
          delete ref.clip.gainKeys;
        }
        updatedClips.push({
          list: ref.list,
          id: ref.clip.id,
          name: ref.clip.name,
          gainKeyCount: duckRes.gainKeys.length,
          gainKeys: duckRes.gainKeys,
        });
      }

      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          sourceType: detected.sourceType,
          thresholdDb: detected.thresholdDb,
          regions: detected.regions,
          updatedClips,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.autoMatch",
    namespace: "audio",
    summary: "Measure BS.1770 LUFS of clip(s) and apply gain offset to hit target LUFS safely",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      targets: { type: "array", required: false },
      role: { type: "string", required: false },
      targetLufs: { type: "number", required: false },
      ceiling: { type: "number", required: false },
      audioPath: { type: "string", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const resolveAudio = openProjectSoundResolver(ctx);
      const ceiling = params?.ceiling !== undefined ? Number(params.ceiling) : MIX_CEILING;

      const refs = [];
      if (Array.isArray(params?.targets)) {
        for (const tid of params.targets) refs.push(findClipRef(doc, { id: tid }));
      } else if (hasClipSelector(params)) {
        refs.push(findClipRef(doc, params));
      } else {
        for (const list of ["beds", "sfx"]) {
          doc[list].forEach((clip, index) => {
            const clipRole = inferClipRoleForAutoMatch(doc, clip, list);
            if (!params?.role || clipRole === params.role) {
              refs.push({ list, index, clip });
            }
          });
        }
      }
      if (refs.length === 0) {
        throw new Error("No matching clips found for audio.autoMatch");
      }

      const matched = [];
      for (const ref of refs) {
        const clipRole = inferClipRoleForAutoMatch(doc, ref.clip, ref.list);
        const targetLufs =
          params?.targetLufs !== undefined
            ? Number(params.targetLufs)
            : DEFAULT_ROLE_LUFS[clipRole] ?? -18;
        const audioFile = params?.audioPath
          ? resolve(ctx?.projectDir ?? process.cwd(), params.audioPath)
          : resolveAudio(ref.clip.name);
        if (!audioFile || !existsSync(audioFile)) {
          matched.push({
            id: ref.clip.id,
            name: ref.clip.name,
            skipped: true,
            reason: `audio file not found for "${ref.clip.name}"`,
          });
          continue;
        }
        const res = computeClipGainOffset(ref.clip, targetLufs, audioFile, ceiling);
        if (!res.skipped) {
          offsetGain(ref.clip, res.delta);
        }
        matched.push({
          list: ref.list,
          id: ref.clip.id,
          name: ref.clip.name,
          role: clipRole,
          targetLufs,
          ...res,
        });
      }

      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          ceiling,
          matched,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.beats.snap",
    namespace: "audio",
    summary: "Snap target sfx/beds/cam/markers timestamps to the nearest musical beat within maxShiftMs",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      targets: { type: "array", required: false },
      doc: { type: "string", required: false, description: "sound (default), cam, or markers" },
      beats: { type: "array", required: false },
      beatClip: { type: "string", required: false },
      audioPath: { type: "string", required: false },
      maxShiftMs: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const resolveAudio = openProjectSoundResolver(ctx);
      const maxShiftS = (params?.maxShiftMs !== undefined ? Number(params.maxShiftMs) : 120) / 1000;

      let beats = null;
      if (Array.isArray(params?.beats)) {
        beats = params.beats.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
      } else if (params?.beatClip) {
        const bRef = findClipRef(doc, { id: params.beatClip });
        const offset = bRef.list === "beds" ? bRef.clip.from : bRef.clip.at;
        if (Array.isArray(bRef.clip.beats) && bRef.clip.beats.length > 0) {
          beats = bRef.clip.beats.map((t) => t + offset);
        } else {
          const f = resolveAudio(bRef.clip.name);
          if (f) {
            const plan = planBeatRemix(f, clipSpan(bRef.clip, bRef.list)[1] - offset);
            beats = plan.beats.map((t) => t + offset);
          }
        }
      } else if (params?.audioPath) {
        const f = resolve(ctx?.projectDir ?? process.cwd(), params.audioPath);
        const pcm = decodeAudioPcm(f, { mono: true, maxDurationS: 600 });
        beats = planBeatRemix({ channelData: pcm.channelData, sampleRate: pcm.sampleRate }, pcm.duration).beats;
      } else {
        for (const b of doc.beds) {
          if (Array.isArray(b.beats) && b.beats.length > 0) {
            beats = b.beats.map((t) => t + b.from);
            break;
          }
        }
      }
      if (!beats || beats.length === 0) {
        throw new Error("No beats available (pass beats[], beatClip, or audioPath, or define beats[] on a bed)");
      }

      const nearestBeat = (t) => {
        let best = beats[0];
        let bestDist = Math.abs(t - best);
        for (let i = 1; i < beats.length; i++) {
          const d = Math.abs(t - beats[i]);
          if (d < bestDist) {
            bestDist = d;
            best = beats[i];
          }
        }
        return { beat: best, deltaMs: round3((best - t) * 1000), absDiff: bestDist };
      };

      const targetDoc = params?.doc ?? "sound";
      const moved = [];
      const skipped = [];
      let maxDeltaMs = 0;

      if (targetDoc === "cam" || targetDoc === "markers") {
        const client = getClient(ctx);
        const other = await client.read(targetDoc);
        const data = structuredClone(other?.data);
        const rows = targetDoc === "cam" ? data : data?.items ?? data;
        if (!Array.isArray(rows)) {
          throw new Error(`Unexpected ${targetDoc} timeline shape`);
        }
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const tField = row?.t !== undefined ? "t" : row?.at !== undefined ? "at" : null;
          if (!tField || !Number.isFinite(row[tField])) continue;
          const snap = nearestBeat(row[tField]);
          if (snap.absDiff <= maxShiftS && snap.absDiff > 1e-6) {
            const fromT = row[tField];
            row[tField] = round3(snap.beat);
            maxDeltaMs = Math.max(maxDeltaMs, Math.abs(snap.deltaMs));
            moved.push({ index: i, id: row.id, from: fromT, to: row[tField], deltaMs: snap.deltaMs });
          } else {
            skipped.push({ index: i, id: row.id, t: row[tField], nearestBeat: snap.beat, deltaMs: snap.deltaMs });
          }
        }
        if (moved.length > 0) {
          rows.sort((a, b) => (a?.t ?? a?.at ?? 0) - (b?.t ?? b?.at ?? 0));
          if (!params?.dryRun) {
            await client.write(targetDoc, other.version, data);
          }
        }
        const dryRun = isDryRunCtx(params, ctx);
        return {
          changed: dryRun || moved.length === 0 ? [] : [targetDoc],
          result: { doc: targetDoc, beatCount: beats.length, moved, skipped, maxDeltaMs: round3(maxDeltaMs), dryRun },
        };
      }

      const refs = [];
      if (Array.isArray(params?.targets)) {
        for (const tid of params.targets) refs.push(findClipRef(doc, { id: tid }));
      } else if (hasClipSelector(params)) {
        refs.push(findClipRef(doc, params));
      } else if (params?.list === "beds" || params?.list === "sfx") {
        doc[params.list].forEach((clip, index) => refs.push({ list: params.list, index, clip }));
      } else {
        doc.sfx.forEach((clip, index) => refs.push({ list: "sfx", index, clip }));
      }

      for (const ref of refs) {
        const t = ref.list === "beds" ? ref.clip.from : ref.clip.at;
        const snap = nearestBeat(t);
        if (snap.absDiff <= maxShiftS && snap.absDiff > 1e-6) {
          if (ref.list === "beds") {
            const dur = ref.clip.to - ref.clip.from;
            ref.clip.from = round3(snap.beat);
            ref.clip.to = round3(snap.beat + dur);
          } else {
            ref.clip.at = round3(snap.beat);
          }
          maxDeltaMs = Math.max(maxDeltaMs, Math.abs(snap.deltaMs));
          moved.push({
            list: ref.list,
            id: ref.clip.id,
            name: ref.clip.name,
            from: t,
            to: round3(snap.beat),
            deltaMs: snap.deltaMs,
          });
        } else {
          skipped.push({
            list: ref.list,
            id: ref.clip.id,
            name: ref.clip.name,
            t,
            nearestBeat: snap.beat,
            deltaMs: snap.deltaMs,
          });
        }
      }

      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = moved.length > 0 ? await commitSoundDoc(ctx, version, doc, params) : { version };
      return {
        changed: dryRun || moved.length === 0 ? [] : ["sound"],
        result: {
          doc: "sound",
          beatCount: beats.length,
          moved,
          skipped,
          maxDeltaMs: round3(maxDeltaMs),
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.remix",
    namespace: "audio",
    summary: "Beat-aware music retiming to target duration with equal-power crossfades",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      audioPath: { type: "string", required: false },
      duration: { type: "number", required: false },
      seconds: { type: "number", required: false },
      segments: { type: "number", required: false },
      variations: { type: "number", required: false },
      mode: { type: "string", required: false, description: "clips (default) or plan" },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const targetDuration = Number(params?.duration ?? params?.seconds);
      if (!Number.isFinite(targetDuration) || targetDuration <= 0) {
        throw new Error('audio.remix requires positive "duration" (or "seconds")');
      }
      const resolveAudio = openProjectSoundResolver(ctx);

      const dryRun = isDryRunCtx(params, ctx);
      if (!hasClipSelector(params) && params?.audioPath) {
        const audioFile = resolve(ctx?.projectDir ?? process.cwd(), params.audioPath);
        const plan = planBeatRemix(audioFile, targetDuration, {
          segments: params?.segments,
          variations: params?.variations,
        });
        return { changed: [], result: { plan, dryRun } };
      }

      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const audioFile = params?.audioPath
        ? resolve(ctx?.projectDir ?? process.cwd(), params.audioPath)
        : resolveAudio(ref.clip.name);
      if (!audioFile || !existsSync(audioFile)) {
        throw new Error(`Audio file not found for clip "${ref.clip.name}"`);
      }

      const plan = planBeatRemix(audioFile, targetDuration, {
        segments: params?.segments,
        variations: params?.variations,
        beats: Array.isArray(ref.clip.beats) && ref.clip.beats.length >= 4 ? ref.clip.beats : undefined,
      });

      const mode = params?.mode ?? (ref.list === "beds" ? "clips" : "plan");
      if (mode === "plan" || ref.list !== "beds") {
        if (ref.list === "beds") {
          ref.clip.to = round3(ref.clip.from + plan.actualDuration);
        } else {
          ref.clip.length = round3(plan.actualDuration);
        }
        ref.clip.bpm = plan.bpm;
        ref.clip.beats = plan.beats;
        ref.clip.remix = {
          targetDuration: plan.targetDuration,
          actualDuration: plan.actualDuration,
          crossfadeS: plan.crossfadeS,
          segments: plan.segments,
        };
        const writeRes = await commitSoundDoc(ctx, version, doc, params);
        return {
          changed: dryRun ? [] : ["sound"],
          result: {
            mode: "plan",
            plan,
            clip: ref.clip,
            version: writeRes?.version ?? version,
            dryRun,
          },
        };
      }

      const orig = ref.clip;
      const baseFrom = orig.from;
      const usedIds = collectExistingIds(doc);
      const replacements = plan.segments.map((seg, i) => {
        const segClip = structuredClone(orig);
        segClip.id = i === 0 ? orig.id : allocClipId(usedIds, "bed");
        segClip.from = round3(baseFrom + seg.start);
        segClip.to = round3(baseFrom + seg.start + seg.duration);
        segClip.start = round3((orig.start ?? 0) + seg.sourceIn);
        segClip.fadeIn = i === 0 ? orig.fadeIn ?? 0 : seg.crossfadeS;
        segClip.fadeOut = i === plan.segments.length - 1 ? orig.fadeOut ?? 0 : seg.crossfadeS;
        segClip.bpm = plan.bpm;
        delete segClip.gainKeys;
        if (i === 0) segClip.remixPlan = plan;
        return segClip;
      });
      doc.beds.splice(ref.index, 1, ...replacements);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          mode: "clips",
          plan,
          createdIds: replacements.map((c) => c.id),
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });

  registry.register({
    id: "audio.sync",
    namespace: "audio",
    summary: "Synchronize a clip via GCC-PHAT audio correlation or align to a spoken word in voice_map.json",
    effect: "write",
    params: {
      id: { type: "string", required: false },
      clip: { type: "string", required: false },
      list: { type: "string", required: false },
      index: { type: "number", required: false },
      ref: { type: "string", required: false, description: "Reference clip id" },
      refId: { type: "string", required: false },
      refPath: { type: "string", required: false, description: "Reference audio file path" },
      audioPath: { type: "string", required: false },
      toWord: { type: "string", required: false, description: "Word in voice_map.json to align to" },
      occurrence: { type: "number", required: false, description: "0-based match index for toWord" },
      anchor: { type: "string", required: false, description: "start | attack | peak | end" },
      voiceMap: { type: "string", required: false },
      maxLagSeconds: { type: "number", required: false },
      beta: { type: "number", required: false },
      dryRun: { type: "boolean", required: false },
      diff: { type: "boolean", required: false },
    },
    enabled: hasTimelineClient,
    async run(params, ctx) {
      const { version, doc } = await readSoundDoc(ctx);
      const ref = findClipRef(doc, params);
      const resolveAudio = openProjectSoundResolver(ctx);

      if (typeof params?.toWord === "string" && params.toWord.trim()) {
        const vmPath = resolveVoiceMapPath(ctx, params?.voiceMap);
        if (!vmPath || !existsSync(vmPath)) {
          throw new Error("voice_map.json not found for --to-word audio sync");
        }
        const voiceMap = JSON.parse(readFileSync(vmPath, "utf8"));
        const words = extractWordsFromVoiceMap(voiceMap);
        const needle = normalizeWordToken(params.toWord);
        const matches = words.filter((w) => normalizeWordToken(w.w) === needle);
        if (matches.length === 0) {
          throw new Error(`Word "${params.toWord}" not found in "${vmPath}"`);
        }
        const occ = Math.max(0, Math.trunc(params?.occurrence ?? 0));
        if (occ >= matches.length) {
          throw new Error(
            `Word "${params.toWord}" has ${matches.length} occurrence(s), requested index ${occ}`,
          );
        }
        const word = matches[occ];
        const anchorMode = params?.anchor ?? "start";
        let anchorOffset = 0;
        if (anchorMode !== "start") {
          const clipFile = resolveAudio(ref.clip.name);
          if (clipFile && existsSync(clipFile)) {
            const pcm = decodeAudioPcm(clipFile);
            anchorOffset = syncPoint(pcm.channelData, pcm.sampleRate, anchorMode);
          }
        }
        const targetTime = Math.max(0, round3((anchorMode === "end" ? word.e : word.s) - anchorOffset));
        if (ref.list === "beds") {
          const dur = ref.clip.to - ref.clip.from;
          ref.clip.from = targetTime;
          ref.clip.to = round3(targetTime + dur);
        } else {
          ref.clip.at = targetTime;
        }
        const dryRun = isDryRunCtx(params, ctx);
        const writeRes = await commitSoundDoc(ctx, version, doc, params);
        return {
          changed: dryRun ? [] : ["sound"],
          result: {
            mode: "word",
            word,
            anchor: anchorMode,
            anchorOffset: round3(anchorOffset),
            movedTo: targetTime,
            clip: ref.clip,
            version: writeRes?.version ?? version,
            dryRun,
          },
        };
      }

      const targetFile = params?.audioPath
        ? resolve(ctx?.projectDir ?? process.cwd(), params.audioPath)
        : resolveAudio(ref.clip.name);
      if (!targetFile || !existsSync(targetFile)) {
        throw new Error(`Target clip audio file not found for "${ref.clip.name}"`);
      }

      let refFile = null;
      let refTimelineStart = 0;
      let refSourceStart = 0;
      if (params?.refPath) {
        refFile = resolve(ctx?.projectDir ?? process.cwd(), params.refPath);
      } else if (params?.ref || params?.refId) {
        const rClip = findClipRef(doc, { id: params.ref ?? params.refId });
        refTimelineStart = rClip.list === "beds" ? rClip.clip.from : rClip.clip.at;
        refSourceStart = rClip.clip.start ?? 0;
        refFile = resolveAudio(rClip.clip.name);
      } else {
        throw new Error('audio.sync requires "toWord" or "ref" / "refPath"');
      }

      if (!refFile || !existsSync(refFile)) {
        throw new Error(`Reference audio file not found: "${refFile ?? params?.ref}"`);
      }

      const syncRes = findAudioSyncOffset(refFile, targetFile, {
        maxLagSeconds: params?.maxLagSeconds,
        beta: params?.beta,
      });

      const targetSourceStart = ref.clip.start ?? 0;
      const alignedStart = Math.max(
        0,
        round4(refTimelineStart - refSourceStart + targetSourceStart + syncRes.offsetSeconds),
      );
      if (ref.list === "beds") {
        const dur = ref.clip.to - ref.clip.from;
        ref.clip.from = round3(alignedStart);
        ref.clip.to = round3(alignedStart + dur);
      } else {
        ref.clip.at = round3(alignedStart);
      }

      const dryRun = isDryRunCtx(params, ctx);
      const writeRes = await commitSoundDoc(ctx, version, doc, params);
      return {
        changed: dryRun ? [] : ["sound"],
        result: {
          mode: "gcc-phat",
          movedTo: round3(alignedStart),
          ...syncRes,
          clip: ref.clip,
          version: writeRes?.version ?? version,
          dryRun,
        },
      };
    },
  });
};
