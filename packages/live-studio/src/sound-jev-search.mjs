import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import * as z from "zod";

import { choiceRequest, fitRequest, jevJudge } from "../../clip-catalog/jev.ts";
import {
  createAudioSearchIndex,
  searchAudioDocuments,
  tokenizeAudioText,
} from "../app/sound/audio-search.ts";
import { classifyPopularSound } from "./sound-kit-classify.mjs";
import { SOUND_KIT_DIR, withFileLock } from "./sound-kit.mjs";

export const JEV_RETENTION_DAYS = 30;
export const JEV_RETENTION_MS = JEV_RETENTION_DAYS * 86_400_000;
export const JEV_HISTORY_FILE = join(SOUND_KIT_DIR, "jev-search-history.json");
export const JEV_CHOICE_MAX = 255;
export const JEV_HEAT_SIZE = 200;
export const JEV_DEFAULT_LIMIT = 30;
export const JEV_FREE_ROUTE_NAME = "OpenCode Zen free";
export const JEV_PAID_ROUTE_NAME = "OpenRouter (paid)";
export const JEV_FREE_MODEL = "jev-1.13-free";
export const JEV_PAID_MODEL = "typesafe/jev-1.14";
export const JEV_SPEND_CAP_USD = 0.05;

const MAX_UNPINNED_RUNS = 200;
const LONG_SOUND_SEC = 10;
const PAID_MIN_USD_PER_1K_IN = 0.0001;
const PAID_MAX_USD_PER_1K_IN = 0.0006;
const PAID_MIN_USD_PER_1K_OUT = 0.0003;
const PAID_MAX_USD_PER_1K_OUT = 0.0018;
const RETRY_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export const isSafeJevRunId = (value) => typeof value === "string" && RUN_ID_RE.test(value);

export const JevSearchScopeSchema = z.object({
  mode: z.enum(["library", "kit"]),
  group: z.string().trim().max(64).optional(),
  leaf: z.string().trim().max(64).optional(),
  origin: z.string().trim().max(32).optional(),
  edition: z.string().trim().max(32).optional(),
  source: z.string().trim().max(120).optional(),
  kitTab: z.string().trim().max(32).optional(),
  kitCategory: z.string().trim().max(64).optional(),
  label: z.string().trim().min(1).max(160),
});

export const JevEstimateInputSchema = z.object({
  query: z.string().trim().min(1).max(300),
  scope: JevSearchScopeSchema,
  candidateIds: z.array(z.string().trim().min(1).max(200)).max(50_000).optional(),
  limit: z.number().int().min(10).max(50).default(JEV_DEFAULT_LIMIT),
  scanMode: z.enum(["full", "shortlist"]).default("full"),
});

export const JevRunInputSchema = JevEstimateInputSchema.extend({
  force: z.boolean().default(false),
});

export const JevPinInputSchema = z.object({
  pinned: z.boolean(),
});

const sleepSync = (ms) => {
  if (typeof Bun !== "undefined" && typeof Bun.sleepSync === "function") {
    Bun.sleepSync(ms);
    return;
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {}
};

const writeAtomicJson = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmp, payload, "utf8");
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, file);
        return;
      } catch (err) {
        if (!RETRY_RENAME_CODES.has(err?.code) || attempt >= 8) throw err;
        sleepSync(15 * (attempt + 1));
      }
    }
  } finally {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true });
    } catch {}
  }
};

const readJsonSafe = (file, fallback) => {
  if (!existsSync(file)) return fallback;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
      return JSON.parse(raw);
    } catch (err) {
      if (RETRY_RENAME_CODES.has(err?.code) && attempt < 5) {
        sleepSync(12 * (attempt + 1));
        continue;
      }
      return fallback;
    }
  }
};

export const defaultKeyPresent = (env, file) =>
  Boolean(
    process.env[env]?.trim() ||
      (() => {
        try {
          return readFileSync(join(homedir(), ".secrets", file), "utf8")
            .split(/\r?\n/)
            .some(
              (line) =>
                line.trim() && !line.trim().startsWith("#") && line.split("=").at(-1).trim(),
            );
        } catch {
          return false;
        }
      })(),
  );

export const defaultReadQuota = () => {
  const file = join(homedir(), ".cache", "mc-films", "jev-quota.json");
  const parsed = readJsonSafe(file, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
};

const toFutureCooldownMs = (raw, nowMs) => {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const ms = num < 1e12 ? Math.round(num * 1000) : Math.round(num);
  return ms > nowMs ? ms : null;
};

export const readJevProviderStatus = ({
  keyPresent = defaultKeyPresent,
  readQuota = defaultReadQuota,
  now = Date.now,
} = {}) => {
  const nowMs = now();
  const freeKeyPresent = Boolean(keyPresent("OPENCODE_API_KEY", "opencode_zen.env"));
  const paidKeyPresent = Boolean(keyPresent("OPENROUTER_API_KEY", "openrouter.env"));
  const quota = readQuota() ?? {};
  const freeCooldownUntil = toFutureCooldownMs(quota[JEV_FREE_ROUTE_NAME], nowMs);
  const paidCooldownUntil = toFutureCooldownMs(quota[JEV_PAID_ROUTE_NAME], nowMs);

  let activeRoute = "none";
  if (freeKeyPresent && freeCooldownUntil === null) {
    activeRoute = "free";
  } else if (paidKeyPresent && paidCooldownUntil === null) {
    activeRoute = "paid";
  }

  return {
    freeKeyPresent,
    paidKeyPresent,
    freeCooldownUntil,
    paidCooldownUntil,
    activeRoute,
    freeModel: JEV_FREE_MODEL,
    paidModel: JEV_PAID_MODEL,
    spendCapUsd: JEV_SPEND_CAP_USD,
  };
};

const sentenceSlug = (slug) =>
  String(slug ?? "")
    .replace(/[-_/]+/g, " ")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());

const displayTitleOf = (item) => {
  const raw = typeof item.title === "string" ? item.title.trim() : "";
  if (raw) {
    const emDash = raw.indexOf(" — ");
    return emDash > 0 ? raw.slice(0, emDash).trim() : raw;
  }
  const cleaned = String(item.name ?? "").replace(/^(?:bgm|sfx)-/i, "");
  return sentenceSlug(cleaned || item.name);
};

const itemKindOf = (item) =>
  item.kind === "bgm" || item.kind === "sfx" || item.kind === "mc"
    ? item.kind
    : Number(item.seconds ?? 0) >= LONG_SOUND_SEC
      ? "bgm"
      : "sfx";

const sourceOf = (item) => (typeof item.source === "string" && item.source ? item.source : "film");

const originOf = (item) => {
  if (item.origin === "real" || item.origin === "synth" || item.origin === "unknown") {
    return item.origin;
  }
  if (sourceOf(item) === "earshot" || /^(?:ear|syn|synth)[-_]/i.test(String(item.name ?? ""))) {
    return "synth";
  }
  return "real";
};

const editionOf = (item) => (sourceOf(item) === "minecraft" ? "vanilla" : "modded");

const catOf = (item) => item.category ?? (item.source ? "other" : "film");

export const soundJevText = (entry) => {
  const head = `${entry.kind}${entry.category ? ` ${entry.category}` : ""}`;
  const titlePart =
    entry.displayName && entry.originalTitle && entry.displayName !== entry.originalTitle
      ? `${entry.displayName} (${entry.originalTitle})`
      : entry.title;
  const about = entry.for ? ` ${entry.for}` : "";
  const tagsPart = entry.kitTags?.length ? ` Tags: ${entry.kitTags.join(", ")}.` : "";
  const notePart = entry.kitNote ? ` Note: ${entry.kitNote}.` : "";
  const meta = [entry.seconds > 0 ? `${entry.seconds.toFixed(1)}s` : "", entry.source ?? ""]
    .filter(Boolean)
    .join(", ");
  return `${head}: ${titlePart}.${about}${tagsPart}${notePart}${meta ? ` [${meta}]` : ""}`.trim();
};

export const buildSoundJevQuestion = (query) => ({
  wanted: `What a film editor is looking for: ${query}`,
  pick: "Which sound entry fits best?",
  yes: "The editor would use this sound as it is: it matches the sound, mood, or action asked for",
  no: "It is a different sound, or only loosely related to what was asked",
  text: soundJevText,
});

export const scoreTierOf = (fit) => (fit >= 0.7 ? "high" : fit >= 0.35 ? "medium" : "low");

const clamp01 = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num));
};

export const computeTournamentKeep = (n, limit) => {
  if (n <= JEV_CHOICE_MAX) return Math.min(20, Math.max(12, limit));
  const firstHeats = Math.max(1, Math.ceil(n / JEV_HEAT_SIZE));
  return Math.min(20, Math.max(12, Math.ceil(limit / firstHeats)));
};

const deterministicShuffle = (items) => {
  let seed = 7;
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }
  return shuffled;
};

export const estimatePaidCostRange = (inputTokens, outputTokens, activeRoute) => {
  if (activeRoute === "free" || (inputTokens <= 0 && outputTokens <= 0)) {
    return { min: 0, max: 0 };
  }
  const min =
    (inputTokens / 1000) * PAID_MIN_USD_PER_1K_IN + (outputTokens / 1000) * PAID_MIN_USD_PER_1K_OUT;
  const max =
    (inputTokens / 1000) * PAID_MAX_USD_PER_1K_IN + (outputTokens / 1000) * PAID_MAX_USD_PER_1K_OUT;
  return {
    min: Number(min.toFixed(6)),
    max: Number(max.toFixed(6)),
  };
};

export const simulateJevTournament = (candidates, query, limit, activeRoute) => {
  const n = candidates.length;
  if (n === 0) {
    return {
      candidatesToScan: 0,
      choiceCalls: 0,
      noulCalls: 0,
      totalApiCalls: 0,
      keep: computeTournamentKeep(0, limit),
      estInputTokens: 0,
      estOutputTokens: 0,
      estPaidCostUsdMin: 0,
      estPaidCostUsdMax: 0,
    };
  }
  const question = buildSoundJevQuestion(query);
  const keep = computeTournamentKeep(n, limit);
  let list = [...candidates];
  let choiceCalls = 0;
  let totalInputChars = 0;

  while (list.length > JEV_CHOICE_MAX) {
    const shuffled = deterministicShuffle(list);
    const next = [];
    for (let k = 0; k < shuffled.length; k += JEV_HEAT_SIZE) {
      const heat = shuffled.slice(k, k + JEV_HEAT_SIZE);
      choiceCalls += 1;
      totalInputChars += JSON.stringify(choiceRequest(question, heat)).length;
      next.push(...heat.slice(0, Math.min(keep, heat.length)));
    }
    list = next;
  }

  choiceCalls += 1;
  totalInputChars += JSON.stringify(choiceRequest(question, list)).length;

  const noulCount = Math.min(limit, list.length);
  const noulCalls = noulCount > 0 ? 1 : 0;
  if (noulCount > 0) {
    totalInputChars += JSON.stringify(fitRequest(question, list.slice(0, noulCount))).length;
  }

  const totalApiCalls = choiceCalls + noulCalls;
  const estInputTokens = Math.ceil(totalInputChars / 4);
  const estOutputTokens = totalApiCalls * 12 + noulCount * 8;
  const cost = estimatePaidCostRange(estInputTokens, estOutputTokens, activeRoute);

  return {
    candidatesToScan: n,
    choiceCalls,
    noulCalls,
    totalApiCalls,
    keep,
    estInputTokens,
    estOutputTokens,
    estPaidCostUsdMin: cost.min,
    estPaidCostUsdMax: cost.max,
  };
};

const extractCandidateDoc = (entry) => ({
  title:
    entry.displayName && entry.originalTitle && entry.displayName !== entry.originalTitle
      ? `${entry.displayName} ${entry.originalTitle}`
      : entry.title,
  id: `${entry.id} ${entry.family ?? ""}`.trim(),
  category: entry.category ?? "",
  tags: entry.kitTags?.length ? entry.kitTags : undefined,
  description: [entry.for ?? "", entry.kitNote ?? ""].filter(Boolean).join(" "),
  source: entry.source ?? "",
});

export const shortlistCandidatesBm25 = (uniqueCandidates, query, maxCount = JEV_CHOICE_MAX) => {
  if (uniqueCandidates.length <= maxCount) return uniqueCandidates;
  const scored = searchAudioDocuments(uniqueCandidates, query, extractCandidateDoc);
  const picked = [];
  const pickedIds = new Set();
  for (const match of scored) {
    if (picked.length >= maxCount) break;
    if (pickedIds.has(match.item.id)) continue;
    picked.push(match.item);
    pickedIds.add(match.item.id);
  }
  if (picked.length < maxCount) {
    const tokens = [...new Set(tokenizeAudioText(query))];
    if (tokens.length > 1) {
      const idx = createAudioSearchIndex(uniqueCandidates, extractCandidateDoc);
      const partialScores = new Map();
      for (const token of tokens) {
        const hits = idx.search(token);
        for (const hit of hits) {
          if (pickedIds.has(hit.item.id)) continue;
          const prev = partialScores.get(hit.item.id);
          if (prev) prev.score += hit.score;
          else partialScores.set(hit.item.id, { item: hit.item, score: hit.score });
        }
      }
      const rankedPartial = [...partialScores.values()].sort((a, b) => b.score - a.score);
      for (const entry of rankedPartial) {
        if (picked.length >= maxCount) break;
        picked.push(entry.item);
        pickedIds.add(entry.item.id);
      }
    }
  }
  if (picked.length < maxCount) {
    for (const entry of uniqueCandidates) {
      if (picked.length >= maxCount) break;
      if (pickedIds.has(entry.id)) continue;
      picked.push(entry);
      pickedIds.add(entry.id);
    }
  }
  return picked;
};

export const resolveScopedLibraryItems = ({
  library,
  scope,
  candidateIds,
  narrationName = null,
  soundKitState = null,
  favoriteIds = null,
}) => {
  const nonNarration = (library ?? []).filter(
    (item) =>
      item &&
      typeof item.name === "string" &&
      item.name &&
      item.name !== "narration" &&
      item.name !== narrationName &&
      item.audioAssetKind !== "voice",
  );

  if (Array.isArray(candidateIds) && candidateIds.length > 0) {
    const allowed = new Set(candidateIds);
    return nonNarration.filter((item) => allowed.has(item.name));
  }

  if (scope.mode === "kit") {
    const kitItems = soundKitState?.items ?? {};
    const tab = scope.kitTab ?? "core";
    const cat = scope.kitCategory && scope.kitCategory !== "all" ? scope.kitCategory : null;
    return nonNarration.filter((item) => {
      const rec = Object.hasOwn(kitItems, item.name) ? kitItems[item.name] : null;
      const inferredCat = rec?.category ?? classifyPopularSound(item);
      if (tab === "core" || tab === "inbox" || tab === "pass" || tab === "ban") {
        if (!rec || rec.status !== tab) return false;
      } else if (tab === "popular") {
        if (rec?.status === "ban") return false;
        if (!rec && !inferredCat) return false;
      } else {
        if (rec?.status === "ban") return false;
        if (!rec && !inferredCat) return false;
      }
      if (cat && inferredCat !== cat) return false;
      return true;
    });
  }

  const favSet = favoriteIds instanceof Set ? favoriteIds : new Set(favoriteIds ?? []);
  const coreKitSet = new Set(
    Object.values(soundKitState?.items ?? {})
      .filter((item) => item?.status === "core")
      .map((item) => item.id),
  );
  const group = scope.group && scope.group !== "all" ? scope.group : null;
  const leaf = scope.leaf && scope.leaf !== "all" ? scope.leaf : null;
  const origin = scope.origin && scope.origin !== "all" ? scope.origin : null;
  const edition = scope.edition && scope.edition !== "all" ? scope.edition : null;
  const source = scope.source && scope.source !== "all" ? scope.source : null;

  return nonNarration.filter((item) => {
    if (group === "bgm" || group === "sfx" || group === "mc") {
      if (itemKindOf(item) !== group) return false;
      if (leaf && catOf(item) !== leaf) return false;
    } else if (group === "yours") {
      if (leaf === "fav") {
        if (!favSet.has(item.name)) return false;
      } else if (leaf === "kit") {
        if (!coreKitSet.has(item.name)) return false;
      } else if (leaf === "film") {
        if (sourceOf(item) !== "film") return false;
      } else if (!favSet.has(item.name) && !coreKitSet.has(item.name) && sourceOf(item) !== "film") {
        return false;
      }
    } else if (leaf && catOf(item) !== leaf) {
      return false;
    }

    if (group === "mc") {
      if (edition && editionOf(item) !== edition) return false;
    } else if (origin && originOf(item) !== origin) {
      return false;
    }

    if (source && sourceOf(item) !== source) return false;
    return true;
  });
};

export const dedupeSoundCandidates = (items, soundKitState = null) => {
  const kitItems = soundKitState?.items ?? {};
  const byFamily = new Map();
  for (const item of items) {
    const key =
      typeof item.family === "string" && item.family.trim()
        ? `family:${item.family.trim()}`
        : `id:${item.name}`;
    const bucket = byFamily.get(key);
    if (bucket) bucket.push(item);
    else byFamily.set(key, [item]);
  }

  const familyCandidates = [];
  for (const members of byFamily.values()) {
    const sorted = [...members].sort((a, b) => {
      const va = typeof a.variant === "number" && Number.isFinite(a.variant) ? a.variant : Infinity;
      const vb = typeof b.variant === "number" && Number.isFinite(b.variant) ? b.variant : Infinity;
      if (va !== vb) return va - vb;
      return String(a.name).localeCompare(String(b.name));
    });
    const primary = sorted[0];
    const kitMatch =
      (Object.hasOwn(kitItems, primary.name) ? kitItems[primary.name] : null) ??
      sorted.map((m) => (Object.hasOwn(kitItems, m.name) ? kitItems[m.name] : null)).find(Boolean) ??
      null;
    const originalTitle = displayTitleOf(primary);
    const displayName =
      typeof kitMatch?.displayName === "string" ? kitMatch.displayName.trim() : "";
    const kitTags = Array.isArray(kitMatch?.tags)
      ? kitMatch.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];
    const kitNote = typeof kitMatch?.note === "string" ? kitMatch.note.trim() : "";
    familyCandidates.push({
      id: primary.name,
      title: displayName || originalTitle,
      originalTitle,
      ...(displayName ? { displayName } : {}),
      ...(kitTags.length ? { kitTags } : {}),
      ...(kitNote ? { kitNote } : {}),
      ...(primary.family ? { family: primary.family } : {}),
      kind: itemKindOf(primary),
      ...(primary.category ? { category: primary.category } : {}),
      ...(primary.source ? { source: primary.source } : {}),
      seconds: Number.isFinite(Number(primary.seconds)) ? Number(primary.seconds) : 0,
      for: typeof primary.for === "string" ? primary.for.trim() : "",
      variantCount: members.length,
    });
  }

  const byText = new Map();
  const unique = [];
  for (const cand of familyCandidates) {
    const txt = soundJevText(cand);
    const existing = byText.get(txt);
    if (existing) {
      existing.variantCount += cand.variantCount;
    } else {
      const entry = { ...cand };
      byText.set(txt, entry);
      unique.push(entry);
    }
  }
  return unique;
};

const normalizeQueryKey = (query) => query.trim().toLowerCase().replace(/\s+/g, " ");

const normalizeScopeKey = (scope) =>
  JSON.stringify({
    mode: scope.mode,
    group: scope.group ?? "",
    leaf: scope.leaf ?? "",
    origin: scope.origin ?? "",
    edition: scope.edition ?? "",
    source: scope.source ?? "",
    kitTab: scope.kitTab ?? "",
    kitCategory: scope.kitCategory ?? "",
  });

export const computeJevCacheKey = ({ query, scope, scanMode, limit, uniqueIds }) => {
  const sortedIdsHash = createHash("sha1")
    .update([...uniqueIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\n"))
    .digest("hex");
  return createHash("sha1")
    .update(
      JSON.stringify([
        normalizeQueryKey(query),
        normalizeScopeKey(scope),
        scanMode,
        limit,
        sortedIdsHash,
      ]),
    )
    .digest("hex");
};

const normalizeStoredRun = (run) => {
  if (!run || typeof run !== "object" || typeof run.id !== "string" || !isSafeJevRunId(run.id)) {
    return null;
  }
  const createdAtMs =
    typeof run.createdAtMs === "number" && Number.isFinite(run.createdAtMs)
      ? run.createdAtMs
      : Date.parse(String(run.createdAt ?? ""));
  if (!Number.isFinite(createdAtMs)) return null;
  const pinned = run.pinned === true;
  return {
    ...run,
    createdAt:
      typeof run.createdAt === "string" && run.createdAt
        ? run.createdAt
        : new Date(createdAtMs).toISOString(),
    createdAtMs,
    pinned,
    pinnedAt: pinned ? (typeof run.pinnedAt === "string" ? run.pinnedAt : new Date(createdAtMs).toISOString()) : null,
    expiresAtMs: pinned ? null : createdAtMs + JEV_RETENTION_MS,
    results: Array.isArray(run.results) ? run.results : [],
  };
};

const pruneRuns = (runs, nowMs) => {
  const valid = [];
  let changed = false;
  for (const raw of runs) {
    const run = normalizeStoredRun(raw);
    if (!run) {
      changed = true;
      continue;
    }
    if (!run.pinned && run.expiresAtMs !== null && run.expiresAtMs <= nowMs) {
      changed = true;
      continue;
    }
    if (
      raw.pinned !== run.pinned ||
      raw.expiresAtMs !== run.expiresAtMs ||
      raw.pinnedAt !== run.pinnedAt
    ) {
      changed = true;
    }
    valid.push(run);
  }
  valid.sort((a, b) => b.createdAtMs - a.createdAtMs);
  const pinnedRuns = valid.filter((r) => r.pinned);
  const unpinnedRuns = valid.filter((r) => !r.pinned);
  if (unpinnedRuns.length > MAX_UNPINNED_RUNS) {
    changed = true;
  }
  const kept = [...pinnedRuns, ...unpinnedRuns.slice(0, MAX_UNPINNED_RUNS)].sort(
    (a, b) => b.createdAtMs - a.createdAtMs,
  );
  return { runs: kept, changed };
};

export const mapVotedToResults = (voted, limit) => {
  const evaluated = (voted ?? []).filter((entry) => Array.isArray(entry) && entry.length >= 2);
  const withFit = evaluated.some((entry) => entry[2] !== undefined)
    ? evaluated.filter((entry) => entry[2] !== undefined)
    : evaluated;

  const mapped = withFit.map(([rawVote, item, rawFit]) => {
    const fit = clamp01(rawFit ?? 0);
    const vote = clamp01(rawVote ?? 0);
    const score = Math.round(fit * 100);
    return {
      rank: 0,
      id: item.id,
      title: item.title,
      ...(item.family ? { family: item.family } : {}),
      kind: item.kind,
      ...(item.category ? { category: item.category } : {}),
      ...(item.source ? { source: item.source } : {}),
      seconds: item.seconds,
      variantCount: item.variantCount,
      fit,
      vote,
      score,
      tier: scoreTierOf(fit),
    };
  });

  mapped.sort((a, b) => {
    if (b.fit !== a.fit) return b.fit - a.fit;
    if (b.vote !== a.vote) return b.vote - a.vote;
    return a.id.localeCompare(b.id);
  });

  return mapped.slice(0, limit).map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
};

export const openSoundJevSearch = ({
  historyFile = JEV_HISTORY_FILE,
  judge = jevJudge,
  keyPresent = defaultKeyPresent,
  readQuota = defaultReadQuota,
  soundKit = null,
  now = Date.now,
} = {}) => {
  const readPrunedUnlocked = () => {
    const parsed = readJsonSafe(historyFile, null);
    const rawRuns = Array.isArray(parsed?.runs) ? parsed.runs : [];
    const { runs, changed } = pruneRuns(rawRuns, now());
    return { runs, changed, existed: existsSync(historyFile) };
  };

  const getRuns = () => {
    if (!existsSync(historyFile)) return [];
    const preview = readPrunedUnlocked();
    if (!preview.changed) return preview.runs;
    return withFileLock(historyFile, () => {
      const { runs, changed } = readPrunedUnlocked();
      if (changed) writeAtomicJson(historyFile, { version: 1, runs });
      return runs;
    });
  };

  const mutateRuns = (fn) =>
    withFileLock(historyFile, () => {
      const { runs } = readPrunedUnlocked();
      const result = fn(runs);
      if (result.save) {
        const { runs: nextRuns } = pruneRuns(result.runs, now());
        writeAtomicJson(historyFile, { version: 1, runs: nextRuns });
        return { ...result, runs: nextRuns };
      }
      return { ...result, runs };
    });

  const getProviderStatus = () => readJevProviderStatus({ keyPresent, readQuota, now });

  const getHistory = () => ({
    retentionDays: JEV_RETENTION_DAYS,
    provider: getProviderStatus(),
    runs: getRuns(),
  });

  const prepareSearch = (rawInput, context = {}) => {
    const input = JevEstimateInputSchema.parse(rawInput);
    const soundKitState = context.soundKitState ?? soundKit?.shown?.() ?? null;
    const inScope = resolveScopedLibraryItems({
      library: context.library ?? [],
      scope: input.scope,
      candidateIds: input.candidateIds,
      narrationName: context.narrationName ?? null,
      soundKitState,
      favoriteIds: context.favoriteIds ?? null,
    });
    const unique = dedupeSoundCandidates(inScope, soundKitState);
    const shortlist =
      unique.length > JEV_CHOICE_MAX ? shortlistCandidatesBm25(unique, input.query) : null;
    const candidatesToRun =
      input.scanMode === "shortlist" && shortlist ? shortlist : unique;
    const provider = getProviderStatus();
    const fullSim = simulateJevTournament(unique, input.query, input.limit, provider.activeRoute);
    const shortlistSim = shortlist
      ? simulateJevTournament(shortlist, input.query, input.limit, provider.activeRoute)
      : null;
    const activeSim =
      input.scanMode === "shortlist" && shortlistSim ? shortlistSim : fullSim;
    const cacheKey = computeJevCacheKey({
      query: input.query,
      scope: input.scope,
      scanMode: input.scanMode,
      limit: input.limit,
      uniqueIds: unique.map((c) =>
        c.displayName || c.kitTags?.length || c.kitNote
          ? `${c.id}\0${c.displayName ?? ""}\0${(c.kitTags ?? []).join(",")}\0${c.kitNote ?? ""}`
          : c.id,
      ),
    });
    const runs = getRuns();
    const cachedRun = runs.find((run) => run.cacheKey === cacheKey) ?? null;

    return {
      input,
      inScope,
      unique,
      candidatesToRun,
      provider,
      fullSim,
      shortlistSim,
      activeSim,
      cacheKey,
      runs,
      cachedRun,
    };
  };

  const estimate = (rawInput, context = {}) => {
    const prep = prepareSearch(rawInput, context);
    return {
      query: prep.input.query,
      scope: prep.input.scope,
      limit: prep.input.limit,
      scanMode: prep.input.scanMode,
      totalInScope: prep.inScope.length,
      uniqueCandidates: prep.unique.length,
      candidatesToScan: prep.activeSim.candidatesToScan,
      choiceCalls: prep.activeSim.choiceCalls,
      noulCalls: prep.activeSim.noulCalls,
      totalApiCalls: prep.activeSim.totalApiCalls,
      estInputTokens: prep.activeSim.estInputTokens,
      estOutputTokens: prep.activeSim.estOutputTokens,
      estPaidCostUsdMin: prep.activeSim.estPaidCostUsdMin,
      estPaidCostUsdMax: prep.activeSim.estPaidCostUsdMax,
      provider: prep.provider,
      cachedRun: prep.cachedRun,
      shortlistOption: prep.shortlistSim
        ? {
            candidatesToScan: prep.shortlistSim.candidatesToScan,
            totalApiCalls: prep.shortlistSim.totalApiCalls,
            estInputTokens: prep.shortlistSim.estInputTokens,
            estPaidCostUsdMax: prep.shortlistSim.estPaidCostUsdMax,
          }
        : null,
      fullOption: {
        candidatesToScan: prep.fullSim.candidatesToScan,
        totalApiCalls: prep.fullSim.totalApiCalls,
        estInputTokens: prep.fullSim.estInputTokens,
        estPaidCostUsdMax: prep.fullSim.estPaidCostUsdMax,
      },
    };
  };

  const run = async (rawInput, context = {}) => {
    const parsed = JevRunInputSchema.parse(rawInput);
    const prep = prepareSearch(parsed, context);

    if (!parsed.force && prep.cachedRun) {
      return {
        run: prep.cachedRun,
        fromCache: true,
        runs: prep.runs,
      };
    }

    const startedAt = now();
    let results = [];
    let responseCalls = 0;
    let requestCalls = 0;
    let routeUsed = "";
    let modelUsed = "";
    let reportedCostSum = 0;
    let sawReportedCost = false;
    let usageInputTokens = 0;
    let usageOutputTokens = 0;
    let requestInputChars = 0;

    if (prep.candidatesToRun.length > 0) {
      const question = buildSoundJevQuestion(parsed.query);
      const show = Math.min(parsed.limit, prep.candidatesToRun.length);
      const keep = prep.activeSim.keep;
      const voted = await judge(question, prep.candidatesToRun, show, {
        choiceMax: JEV_CHOICE_MAX,
        heat: JEV_HEAT_SIZE,
        keep,
        dedupe: false,
        spendCap: JEV_SPEND_CAP_USD,
        onTrace: (event) => {
          if (!event || typeof event !== "object") return;
          if (event.phase === "choice" || event.phase === "noul") {
            requestCalls += 1;
            if (event.request) {
              requestInputChars += JSON.stringify(event.request).length;
            }
          }
          if (event.phase === "response") {
            responseCalls += 1;
            if (typeof event.route === "string" && event.route) routeUsed = event.route;
            const reqModel = event.request?.model ?? event.model;
            if (typeof reqModel === "string" && reqModel) modelUsed = reqModel;
            const cost = event.cost ?? event.usage?.cost;
            if (typeof cost === "number" && Number.isFinite(cost)) {
              reportedCostSum += cost;
              sawReportedCost = true;
            }
            const usage = event.usage;
            if (usage && typeof usage === "object") {
              const inTok = Number(usage.prompt_tokens ?? usage.input_tokens);
              const outTok = Number(usage.completion_tokens ?? usage.output_tokens);
              if (Number.isFinite(inTok) && inTok > 0) usageInputTokens += inTok;
              if (Number.isFinite(outTok) && outTok > 0) usageOutputTokens += outTok;
            }
          }
        },
      });
      results = mapVotedToResults(voted, parsed.limit);
    }

    const finishedAt = now();
    const finalRouteUsed =
      routeUsed ||
      (prep.provider.activeRoute === "free"
        ? JEV_FREE_ROUTE_NAME
        : prep.provider.activeRoute === "paid"
          ? JEV_PAID_ROUTE_NAME
          : "none");
    const finalModelUsed =
      modelUsed ||
      (prep.provider.activeRoute === "free"
        ? prep.provider.freeModel
        : prep.provider.activeRoute === "paid"
          ? prep.provider.paidModel
          : "none");
    const finalApiCalls =
      prep.candidatesToRun.length === 0
        ? 0
        : responseCalls || requestCalls || prep.activeSim.totalApiCalls;
    const finalInputTokens =
      prep.candidatesToRun.length === 0
        ? 0
        : usageInputTokens ||
          (requestInputChars > 0 ? Math.ceil(requestInputChars / 4) : prep.activeSim.estInputTokens);
    const finalOutputTokens =
      prep.candidatesToRun.length === 0
        ? 0
        : usageOutputTokens || prep.activeSim.estOutputTokens;
    const finalReportedCostUsd =
      prep.candidatesToRun.length === 0
        ? 0
        : sawReportedCost
          ? Number(reportedCostSum.toFixed(6))
          : finalRouteUsed.toLowerCase().includes("free")
            ? 0
            : null;

    const createdAtMs = finishedAt;
    const savedRun = {
      id: `jev_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
      cacheKey: prep.cacheKey,
      query: parsed.query,
      scope: parsed.scope,
      scanMode: parsed.scanMode,
      limit: parsed.limit,
      createdAt: new Date(createdAtMs).toISOString(),
      createdAtMs,
      expiresAtMs: createdAtMs + JEV_RETENTION_MS,
      pinned: false,
      pinnedAt: null,
      stats: {
        totalInScope: prep.inScope.length,
        uniqueCandidates: prep.unique.length,
        candidatesScanned: prep.candidatesToRun.length,
        apiCalls: finalApiCalls,
        routeUsed: finalRouteUsed,
        modelUsed: finalModelUsed,
        reportedCostUsd: finalReportedCostUsd,
        inputTokens: finalInputTokens,
        outputTokens: finalOutputTokens,
        durationMs: Math.max(0, finishedAt - startedAt),
      },
      results,
    };

    const { runs } = mutateRuns((existing) => ({
      save: true,
      runs: [savedRun, ...existing],
    }));

    return {
      run: savedRun,
      fromCache: false,
      runs,
    };
  };

  const setPinned = (id, pinned) => {
    if (!isSafeJevRunId(id)) return null;
    const checked = JevPinInputSchema.parse({ pinned });
    const res = mutateRuns((existing) => {
      const idx = existing.findIndex((r) => r.id === id);
      if (idx === -1) return { save: false, found: null, runs: existing };
      const target = existing[idx];
      const nowMs = now();
      const updated = {
        ...target,
        pinned: checked.pinned,
        pinnedAt: checked.pinned ? new Date(nowMs).toISOString() : null,
        expiresAtMs: checked.pinned ? null : target.createdAtMs + JEV_RETENTION_MS,
      };
      const next = [...existing];
      next[idx] = updated;
      return { save: true, found: updated, runs: next };
    });
    return res.found ? { run: res.found, runs: res.runs } : null;
  };

  const deleteRun = (id) => {
    if (!isSafeJevRunId(id)) return null;
    const res = mutateRuns((existing) => {
      const next = existing.filter((r) => r.id !== id);
      if (next.length === existing.length) return { save: false, deleted: false, runs: existing };
      return { save: true, deleted: true, runs: next };
    });
    return res.deleted ? { deleted: true, runs: res.runs } : null;
  };

  return {
    file: historyFile,
    getHistory,
    getProviderStatus,
    estimate,
    run,
    setPinned,
    deleteRun,
  };
};
