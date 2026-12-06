import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Hono } from "hono";

import { JevRunError } from "../../clip-catalog/jev.ts";
import { mountSoundJev } from "../src/sound-jev-api.mjs";
import {
  computeTournamentKeep,
  dedupeSoundCandidates,
  JEV_RETENTION_DAYS,
  JEV_RETENTION_MS,
  mapVotedToResults,
  openSoundJevSearch,
  readJevProviderStatus,
  scoreTierOf,
  simulateJevTournament,
} from "../src/sound-jev-search.mjs";

const withTempHistory = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "sound-jev-"));
  const historyFile = join(dir, "jev-search-history.json");
  try {
    await fn({ dir, historyFile });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const makeLibrary = () => [
  {
    name: "narration",
    kind: "sfx",
    category: "voice",
    title: "Film Narration",
    seconds: 42,
  },
  {
    name: "custom-voiceover",
    kind: "sfx",
    category: "voice",
    title: "Voice Track",
    seconds: 15,
  },
  {
    name: "whoosh-air-1",
    kind: "sfx",
    category: "transitions",
    title: "Fast Air Whoosh",
    for: "snappy camera transition whip",
    seconds: 0.45,
    source: "mixkit",
    family: "whoosh-air",
    variant: 1,
  },
  {
    name: "whoosh-air-2",
    kind: "sfx",
    category: "transitions",
    title: "Fast Air Whoosh 2",
    for: "snappy camera transition whip",
    seconds: 0.48,
    source: "mixkit",
    family: "whoosh-air",
    variant: 2,
  },
  {
    name: "impact-boom",
    kind: "sfx",
    category: "impacts",
    title: "Deep Sub Boom",
    for: "heavy low impact hit",
    seconds: 0.9,
    source: "openfilm",
  },
  {
    name: "mc-stone-step-1",
    kind: "mc",
    category: "footsteps",
    title: "Stone Step",
    for: "walking on stone blocks",
    seconds: 0.25,
    source: "minecraft",
    family: "mc-stone-step",
    variant: 1,
  },
  {
    name: "mc-stone-step-2",
    kind: "mc",
    category: "footsteps",
    title: "Stone Step 2",
    for: "walking on stone blocks",
    seconds: 0.28,
    source: "minecraft",
    family: "mc-stone-step",
    variant: 2,
  },
  {
    name: "mc-mod-creak",
    kind: "mc",
    category: "blocks",
    title: "Wooden Door Creak",
    for: "heavy wooden door opening",
    seconds: 0.7,
    source: "macaws-doors",
  },
  {
    name: "bgm-tense-pulse",
    kind: "bgm",
    category: "tense",
    title: "Tense Synth Pulse",
    for: "suspenseful driving underscore",
    seconds: 85,
    source: "openfilm",
    origin: "synth",
  },
];

const makeLargeLibrary = (count, extraTail = []) => {
  const items = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      name: `sfx-generic-${String(i).padStart(4, "0")}`,
      kind: "sfx",
      category: "foley",
      title: `Ambient Room Clatter ${i}`,
      for: `generic background prop noise number ${i}`,
      seconds: 0.6,
      source: "mixkit",
    });
  }
  return [...items, ...extraTail];
};

test("simulateJevTournament computes exact Choice + Noul calls and tokens across pool sizes", () => {
  const empty = simulateJevTournament([], "whoosh", 30, "paid");
  assert.equal(empty.choiceCalls, 0);
  assert.equal(empty.noulCalls, 0);
  assert.equal(empty.totalApiCalls, 0);
  assert.equal(empty.estInputTokens, 0);
  assert.equal(empty.estOutputTokens, 0);
  assert.equal(empty.estPaidCostUsdMin, 0);
  assert.equal(empty.estPaidCostUsdMax, 0);

  const small = dedupeSoundCandidates(makeLargeLibrary(120));
  const simSmall = simulateJevTournament(small, "whoosh", 30, "paid");
  assert.equal(simSmall.choiceCalls, 1);
  assert.equal(simSmall.noulCalls, 1);
  assert.equal(simSmall.totalApiCalls, 2);
  assert.equal(simSmall.estOutputTokens, 2 * 12 + 30 * 8);
  assert.ok(simSmall.estInputTokens > 100);
  assert.ok(simSmall.estPaidCostUsdMin > 0);
  assert.ok(simSmall.estPaidCostUsdMax >= simSmall.estPaidCostUsdMin);

  const simFree = simulateJevTournament(small, "whoosh", 30, "free");
  assert.equal(simFree.estPaidCostUsdMin, 0);
  assert.equal(simFree.estPaidCostUsdMax, 0);

  const medium = dedupeSoundCandidates(makeLargeLibrary(400));
  assert.equal(computeTournamentKeep(400, 30), 15);
  const simMed = simulateJevTournament(medium, "whoosh", 30, "paid");
  assert.equal(simMed.choiceCalls, 3);
  assert.equal(simMed.noulCalls, 1);
  assert.equal(simMed.totalApiCalls, 4);

  const thousand = dedupeSoundCandidates(makeLargeLibrary(1000));
  assert.equal(computeTournamentKeep(1000, 30), 12);
  const sim1k = simulateJevTournament(thousand, "whoosh", 30, "paid");
  assert.equal(sim1k.choiceCalls, 6);
  assert.equal(sim1k.noulCalls, 1);
  assert.equal(sim1k.totalApiCalls, 7);

  const huge = dedupeSoundCandidates(makeLargeLibrary(5000));
  const sim5k = simulateJevTournament(huge, "whoosh", 30, "paid");
  assert.equal(sim5k.choiceCalls, 28);
  assert.equal(sim5k.noulCalls, 1);
  assert.equal(sim5k.totalApiCalls, 29);
});

test("readJevProviderStatus detects free, paid fallback on cooldown, expired cooldown, and none", () => {
  const nowMs = 1_750_000_000_000;
  const now = () => nowMs;

  const freeOk = readJevProviderStatus({
    keyPresent: (env) => env === "OPENCODE_API_KEY" || env === "OPENROUTER_API_KEY",
    readQuota: () => ({}),
    now,
  });
  assert.equal(freeOk.activeRoute, "free");
  assert.equal(freeOk.freeKeyPresent, true);
  assert.equal(freeOk.paidKeyPresent, true);
  assert.equal(freeOk.freeCooldownUntil, null);
  assert.equal(freeOk.paidCooldownUntil, null);
  assert.equal(freeOk.freeModel, "jev-1.13-free");
  assert.equal(freeOk.paidModel, "typesafe/jev-1.14");
  assert.equal(freeOk.spendCapUsd, 0.05);

  const freeCooldownSec = Math.floor(nowMs / 1000) + 3600;
  const paidFallback = readJevProviderStatus({
    keyPresent: (env) => env === "OPENCODE_API_KEY" || env === "OPENROUTER_API_KEY",
    readQuota: () => ({ "OpenCode Zen free": freeCooldownSec }),
    now,
  });
  assert.equal(paidFallback.activeRoute, "paid");
  assert.equal(paidFallback.freeCooldownUntil, freeCooldownSec * 1000);
  assert.equal(paidFallback.paidCooldownUntil, null);

  const expiredCooldown = readJevProviderStatus({
    keyPresent: (env) => env === "OPENCODE_API_KEY",
    readQuota: () => ({ "OpenCode Zen free": Math.floor(nowMs / 1000) - 60 }),
    now,
  });
  assert.equal(expiredCooldown.activeRoute, "free");
  assert.equal(expiredCooldown.freeCooldownUntil, null);

  const allCooldown = readJevProviderStatus({
    keyPresent: (env) => env === "OPENCODE_API_KEY" || env === "OPENROUTER_API_KEY",
    readQuota: () => ({
      "OpenCode Zen free": freeCooldownSec,
      "OpenRouter (paid)": freeCooldownSec,
    }),
    now,
  });
  assert.equal(allCooldown.activeRoute, "none");
  assert.equal(allCooldown.freeCooldownUntil, freeCooldownSec * 1000);
  assert.equal(allCooldown.paidCooldownUntil, freeCooldownSec * 1000);

  const none = readJevProviderStatus({
    keyPresent: () => false,
    readQuota: () => ({}),
    now,
  });
  assert.equal(none.activeRoute, "none");
});

test("scoreTierOf and mapVotedToResults enforce high/medium/low thresholds, clamping, and ranking", () => {
  assert.equal(scoreTierOf(0.95), "high");
  assert.equal(scoreTierOf(0.7), "high");
  assert.equal(scoreTierOf(0.699), "medium");
  assert.equal(scoreTierOf(0.35), "medium");
  assert.equal(scoreTierOf(0.349), "low");
  assert.equal(scoreTierOf(0), "low");

  const cands = [
    { id: "a", title: "Alpha", kind: "sfx", seconds: 0.4, variantCount: 3, family: "fam-a" },
    { id: "b", title: "Beta", kind: "sfx", seconds: 0.5, variantCount: 1 },
    { id: "c", title: "Gamma", kind: "mc", seconds: 0.3, variantCount: 2, category: "footsteps" },
    { id: "d", title: "Delta", kind: "bgm", seconds: 60, variantCount: 1, source: "openfilm" },
  ];

  const results = mapVotedToResults(
    [
      [0.4, cands[0], 0.34],
      [0.2, cands[1], 0.7],
      [1.5, cands[2], 1.2],
      [0.9, cands[3], 0.35],
    ],
    3,
  );

  assert.equal(results.length, 3);
  assert.deepEqual(
    results.map((r) => [r.rank, r.id, r.score, r.tier, r.fit, r.vote]),
    [
      [1, "c", 100, "high", 1, 1],
      [2, "b", 70, "high", 0.7, 0.2],
      [3, "d", 35, "medium", 0.35, 0.9],
    ],
  );
  assert.equal(results[0].variantCount, 2);
});

test("estimate provides shortlistOption vs fullOption and BM25F shortlist keeps relevant matches", async () => {
  await withTempHistory(async ({ historyFile }) => {
    const tailTargets = [
      {
        name: "sfx-whoosh-target-a",
        kind: "sfx",
        category: "transitions",
        title: "Cinematic Air Whoosh Whip",
        for: "fast swipe transition",
        seconds: 0.4,
        source: "mixkit",
      },
      {
        name: "sfx-whoosh-target-b",
        kind: "sfx",
        category: "transitions",
        title: "Quick Swoosh Passby",
        for: "camera movement whoosh",
        seconds: 0.35,
        source: "mixkit",
      },
    ];
    const library = makeLargeLibrary(358, tailTargets);
    let capturedPool = [];

    const service = openSoundJevSearch({
      historyFile,
      keyPresent: (env) => env === "OPENROUTER_API_KEY",
      readQuota: () => ({}),
      judge: async (_q, pool, _show, opts) => {
        capturedPool = pool;
        opts.onTrace?.({
          phase: "response",
          route: "OpenRouter (paid)",
          request: { model: "typesafe/jev-1.14" },
          usage: { prompt_tokens: 1200, completion_tokens: 45, cost: 0.0005 },
        });
        return pool.slice(0, 5).map((item, idx) => [0.9 - idx * 0.1, item, 0.85 - idx * 0.15]);
      },
    });

    const scope = { mode: "library", group: "sfx", leaf: "all", label: "Sound effects · All" };
    const estFull = service.estimate(
      { query: "fast air whoosh", scope, limit: 30, scanMode: "full" },
      { library },
    );
    assert.equal(estFull.totalInScope, 360);
    assert.equal(estFull.uniqueCandidates, 360);
    assert.equal(estFull.candidatesToScan, 360);
    assert.equal(estFull.totalApiCalls, 4);
    assert.ok(estFull.shortlistOption !== null);
    assert.equal(estFull.shortlistOption.candidatesToScan, 255);
    assert.equal(estFull.shortlistOption.totalApiCalls, 2);
    assert.equal(estFull.fullOption.candidatesToScan, 360);
    assert.equal(estFull.fullOption.totalApiCalls, 4);

    const estShort = service.estimate(
      { query: "fast air whoosh", scope, limit: 30, scanMode: "shortlist" },
      { library },
    );
    assert.equal(estShort.candidatesToScan, 255);
    assert.equal(estShort.choiceCalls, 1);
    assert.equal(estShort.noulCalls, 1);
    assert.equal(estShort.totalApiCalls, 2);

    const ran = await service.run(
      { query: "fast air whoosh", scope, limit: 20, scanMode: "shortlist" },
      { library },
    );
    assert.equal(ran.fromCache, false);
    assert.equal(capturedPool.length, 255);
    const scannedIds = new Set(capturedPool.map((c) => c.id));
    assert.ok(scannedIds.has("sfx-whoosh-target-a"));
    assert.ok(scannedIds.has("sfx-whoosh-target-b"));
    assert.equal(ran.run.stats.apiCalls, 1);
    assert.equal(ran.run.stats.reportedCostUsd, 0.0005);
    assert.equal(ran.run.stats.inputTokens, 1200);
    assert.equal(ran.run.stats.outputTokens, 45);
  });
});

test("cache hit skips JEV calls, force re-runs, 30-day pruning expires unpinned, pin-forever never expires", async () => {
  await withTempHistory(async ({ historyFile }) => {
    let clockMs = Date.parse("2026-01-01T00:00:00.000Z");
    let judgeCalls = 0;
    const library = makeLibrary();

    const service = openSoundJevSearch({
      historyFile,
      now: () => clockMs,
      keyPresent: (env) => env === "OPENCODE_API_KEY",
      readQuota: () => ({}),
      judge: async (_q, pool, _show, opts) => {
        judgeCalls += 1;
        opts.onTrace?.({
          phase: "response",
          route: "OpenCode Zen free",
          request: { model: "jev-1.13-free" },
          usage: { prompt_tokens: 400, completion_tokens: 30 },
        });
        return pool.map((item, idx) => [
          0.95 - idx * 0.1,
          item,
          idx === 0 ? 0.88 : idx === 1 ? 0.5 : 0.2,
        ]);
      },
    });

    const scope = { mode: "library", group: "sfx", leaf: "all", label: "Sound effects · All" };
    const ctx = { library, narrationName: "custom-voiceover" };

    const first = await service.run(
      { query: "Fast  Air Whoosh", scope, limit: 20, scanMode: "full" },
      ctx,
    );
    assert.equal(first.fromCache, false);
    assert.equal(judgeCalls, 1);
    assert.equal(first.run.stats.totalInScope, 3);
    assert.equal(first.run.stats.uniqueCandidates, 2);
    assert.equal(first.run.pinned, false);
    assert.equal(first.run.expiresAtMs, clockMs + JEV_RETENTION_MS);
    assert.equal(first.run.stats.reportedCostUsd, 0);
    assert.ok(existsSync(historyFile));

    const estHit = service.estimate(
      { query: "fast air whoosh", scope, limit: 20, scanMode: "full" },
      ctx,
    );
    assert.ok(estHit.cachedRun !== null);
    assert.equal(estHit.cachedRun.id, first.run.id);

    const cached = await service.run(
      { query: "fast air whoosh", scope, limit: 20, scanMode: "full" },
      ctx,
    );
    assert.equal(cached.fromCache, true);
    assert.equal(cached.run.id, first.run.id);
    assert.equal(judgeCalls, 1);

    clockMs += 1000;
    const forced = await service.run(
      { query: "fast air whoosh", scope, limit: 20, scanMode: "full", force: true },
      ctx,
    );
    assert.equal(forced.fromCache, false);
    assert.notEqual(forced.run.id, first.run.id);
    assert.equal(judgeCalls, 2);
    assert.equal(forced.runs.length, 2);

    const pinnedRes = service.setPinned(first.run.id, true);
    assert.ok(pinnedRes !== null);
    assert.equal(pinnedRes.run.pinned, true);
    assert.equal(pinnedRes.run.expiresAtMs, null);
    assert.ok(typeof pinnedRes.run.pinnedAt === "string");

    clockMs += 29 * 86_400_000;
    assert.equal(service.getHistory().runs.length, 2);

    clockMs += 2 * 86_400_000;
    const after31Days = service.getHistory();
    assert.equal(after31Days.retentionDays, JEV_RETENTION_DAYS);
    assert.equal(after31Days.runs.length, 1);
    assert.equal(after31Days.runs[0].id, first.run.id);
    assert.equal(after31Days.runs[0].pinned, true);
    assert.equal(after31Days.runs[0].expiresAtMs, null);

    const onDisk = JSON.parse(readFileSync(historyFile, "utf8"));
    assert.equal(onDisk.runs.length, 1);
    assert.equal(onDisk.runs[0].id, first.run.id);

    clockMs += 365 * 86_400_000;
    const afterOneYear = service.getHistory();
    assert.equal(afterOneYear.runs.length, 1);
    assert.equal(afterOneYear.runs[0].id, first.run.id);

    const unpinned = service.setPinned(first.run.id, false);
    assert.ok(unpinned !== null);
    assert.equal(unpinned.run.pinned, false);
    assert.equal(unpinned.run.pinnedAt, null);
    assert.equal(unpinned.runs.length, 0);
  });
});

test("HTTP routes handle history, estimate, run, pin, delete, kit scope, and JevRunError statuses", async () => {
  await withTempHistory(async ({ historyFile }) => {
    const library = makeLibrary();
    const sent = [];
    let failNext = null;

    const soundJev = openSoundJevSearch({
      historyFile,
      keyPresent: (env) => env === "OPENCODE_API_KEY",
      readQuota: () => ({}),
      judge: async (_q, pool, _show, opts) => {
        if (failNext) {
          const err = failNext;
          failNext = null;
          throw err;
        }
        opts.onTrace?.({
          phase: "response",
          route: "OpenCode Zen free",
          request: { model: "jev-1.13-free" },
          usage: { prompt_tokens: 220, completion_tokens: 24 },
        });
        return pool.map((item, idx) => [0.9 - idx * 0.2, item, 0.8 - idx * 0.35]);
      },
    });

    const app = new Hono();
    mountSoundJev(app, {
      film: {
        sound: {
          library: () => library,
          read: () => ({ data: { narration: "custom-voiceover" } }),
        },
      },
      soundKit: {
        shown: () => ({
          items: {
            "whoosh-air-1": { id: "whoosh-air-1", category: "whoosh", status: "core" },
            "impact-boom": { id: "impact-boom", category: "impact", status: "core" },
          },
        }),
      },
      favorites: { shown: () => ({ sounds: ["impact-boom"] }) },
      send: (event) => sent.push(event),
      fresh: (c, data) => {
        c.header("cache-control", "no-store");
        return c.json(data);
      },
      safeErr: (e, fallback) => String(e?.message || fallback),
      soundJev,
    });

    const hist0 = await app.request("/api/sound-jev/history");
    assert.equal(hist0.status, 200);
    const hist0Body = await hist0.json();
    assert.equal(hist0Body.retentionDays, 30);
    assert.deepEqual(hist0Body.runs, []);
    assert.equal(hist0Body.provider.activeRoute, "free");

    const badEst = await app.request("/api/sound-jev/estimate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "", scope: { mode: "library", label: "All" } }),
    });
    assert.equal(badEst.status, 400);

    const kitEst = await app.request("/api/sound-jev/estimate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "punchy whoosh",
        scope: { mode: "kit", kitTab: "core", kitCategory: "whoosh", label: "Core Kit · Whoosh" },
      }),
    });
    assert.equal(kitEst.status, 200);
    const kitEstBody = await kitEst.json();
    assert.equal(kitEstBody.totalInScope, 1);
    assert.equal(kitEstBody.uniqueCandidates, 1);
    assert.equal(kitEstBody.shortlistOption, null);

    const runRes = await app.request("/api/sound-jev/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "stone footsteps",
        scope: { mode: "library", group: "mc", edition: "vanilla", label: "Minecraft · Vanilla" },
        candidateIds: ["mc-stone-step-1", "mc-stone-step-2", "narration", "custom-voiceover"],
        limit: 20,
      }),
    });
    assert.equal(runRes.status, 200);
    const runBody = await runRes.json();
    assert.equal(runBody.fromCache, false);
    assert.equal(runBody.run.stats.totalInScope, 2);
    assert.equal(runBody.run.stats.uniqueCandidates, 1);
    assert.equal(runBody.run.results[0].id, "mc-stone-step-1");
    assert.equal(runBody.run.results[0].variantCount, 2);
    assert.equal(runBody.run.results[0].tier, "high");
    assert.deepEqual(sent, ["sound-jev"]);

    const cachedRes = await app.request("/api/sound-jev/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "stone footsteps",
        scope: { mode: "library", group: "mc", edition: "vanilla", label: "Minecraft · Vanilla" },
        candidateIds: ["mc-stone-step-1", "mc-stone-step-2", "narration", "custom-voiceover"],
        limit: 20,
      }),
    });
    assert.equal(cachedRes.status, 200);
    const cachedBody = await cachedRes.json();
    assert.equal(cachedBody.fromCache, true);
    assert.deepEqual(sent, ["sound-jev"]);

    const pinRes = await app.request(`/api/sound-jev/history/${runBody.run.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned: true }),
    });
    assert.equal(pinRes.status, 200);
    const pinBody = await pinRes.json();
    assert.equal(pinBody.run.pinned, true);
    assert.equal(pinBody.run.expiresAtMs, null);
    assert.equal(sent.length, 2);

    const missingPin = await app.request("/api/sound-jev/history/jev_doesnotexist", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned: false }),
    });
    assert.equal(missingPin.status, 404);

    failNext = new JevRunError("No API key configured", "not-started");
    const err400 = await app.request("/api/sound-jev/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "creaking door",
        scope: { mode: "library", group: "mc", label: "Minecraft" },
      }),
    });
    assert.equal(err400.status, 400);
    assert.match((await err400.json()).error, /No API key/);

    failNext = new JevRunError("Exceeded spend cap", "charge-reported");
    const err502 = await app.request("/api/sound-jev/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "creaking door",
        scope: { mode: "library", group: "mc", label: "Minecraft" },
      }),
    });
    assert.equal(err502.status, 502);
    assert.match((await err502.json()).error, /spend cap/);

    const delRes = await app.request(`/api/sound-jev/history/${runBody.run.id}`, {
      method: "DELETE",
    });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.deleted, true);
    assert.deepEqual(delBody.runs, []);
    assert.equal(sent.length, 3);

    const delAgain = await app.request(`/api/sound-jev/history/${runBody.run.id}`, {
      method: "DELETE",
    });
    assert.equal(delAgain.status, 404);
  });
});

test("sound-jev integrates soundKit displayName, tags, and note into BM25F shortlist, JEV text, and result title", async () => {
  await withTempHistory(async ({ historyFile }) => {
    const tailTarget = {
      name: "sfx-cryptic-999",
      kind: "sfx",
      category: "foley",
      title: "Raw Clip 999",
      for: "unlabeled recording",
      seconds: 0.4,
      source: "mixkit",
    };
    const library = makeLargeLibrary(310, [tailTarget]);
    const kitState = {
      version: 1,
      items: {
        "sfx-cryptic-999": {
          id: "sfx-cryptic-999",
          category: "whoosh",
          status: "core",
          rating: 5,
          displayName: "Zack Hero Whip",
          tags: ["signature", "hero-swipe"],
          note: "use before punchline reveal",
          addedBy: "human",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          lastUsedAt: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      abSlots: [],
      decisions: [],
      customViews: [],
    };
    let capturedPool = [];
    let capturedQuestion = null;

    const service = openSoundJevSearch({
      historyFile,
      keyPresent: (env) => env === "OPENCODE_API_KEY",
      readQuota: () => ({}),
      soundKit: { shown: () => kitState },
      judge: async (q, pool, _show, opts) => {
        capturedQuestion = q;
        capturedPool = pool;
        opts.onTrace?.({
          phase: "response",
          route: "OpenCode Zen free",
          request: { model: "jev-1.13-free" },
          usage: { prompt_tokens: 500, completion_tokens: 20 },
        });
        const target = pool.find((c) => c.id === "sfx-cryptic-999");
        return target ? [[0.98, target, 0.94]] : [];
      },
    });

    const scope = { mode: "library", group: "sfx", leaf: "all", label: "Sound effects · All" };
    const res = await service.run(
      { query: "zack hero-swipe punchline", scope, limit: 20, scanMode: "shortlist" },
      { library },
    );

    assert.equal(capturedPool.length, 255);
    const targetCandidate = capturedPool.find((c) => c.id === "sfx-cryptic-999");
    assert.ok(targetCandidate, "renamed/tagged sound should be shortlisted into top 255");
    const jevLine = capturedQuestion.text(targetCandidate);
    assert.ok(jevLine.includes("Zack Hero Whip (Raw Clip 999)"));
    assert.ok(jevLine.includes("signature, hero-swipe"));
    assert.ok(jevLine.includes("use before punchline reveal"));
    assert.equal(res.run.results[0].id, "sfx-cryptic-999");
    assert.equal(res.run.results[0].title, "Zack Hero Whip");
  });
});
