import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ALL } from "../app/sound/library-view";
import {
  buildVoiceUseCaseIndex,
  DEFAULT_VOICE_FILTERS,
  EMPTY_VOICE_USE_CASE_INDEX,
  filterAndSortVoices,
  selectVoicesFromIndex,
  voiceStarId,
} from "../app/sound/voice-library-view";
import {
  normalizeSharedVoice,
  openVoiceLibrary,
  resolveProviderConfig,
  syncVoiceCatalog,
} from "../src/voice-library.mjs";

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-lib-test-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

const rawEnV4Voice = (overrides = {}) => ({
  voice_id: "v_en_01",
  name: "Narrator Pro",
  category: "Professional",
  use_case: "narrative_story",
  language: "en",
  accent: "british",
  gender: "Male",
  age: "middle-aged",
  descriptive: "Calm",
  description: "Steady documentary narrator.",
  preview_url: "https://storage.googleapis.com/eleven-public-prod/premade/sample.mp3",
  rate: 1,
  free_users_allowed: true,
  usage_character_count_1y: 120000,
  usage_character_count_7d: 9000,
  cloned_by_count: 340,
  liked_by_count: 85,
  featured: true,
  date_unix: 1750000000,
  verified_languages: [{ language: "en", model_id: "eleven_v4" }],
  ...overrides,
});

describe("normalizeSharedVoice", () => {
  test("accepts primary English voices, rejects non-English primary, and drops unsafe preview URLs", () => {
    const spanishWithEn = rawEnV4Voice({
      voice_id: "v_es_01",
      language: "es",
      verified_languages: [
        { language: "es", model_id: "eleven_v4" },
        { language: "en", model_id: "eleven_v4" },
      ],
    });
    expect(normalizeSharedVoice(spanishWithEn)).toBeNull();
    expect(normalizeSharedVoice(rawEnV4Voice({ language: "", locale: "en-GB" }))?.id).toBe(
      "v_en_01",
    );
    expect(normalizeSharedVoice(rawEnV4Voice({ language: "", locale: "es-MX" }))).toBeNull();

    const weird = rawEnV4Voice({
      use_case: "   ",
      preview_url: "javascript:alert(1)",
      verified_languages: [{ language: "en", model_id: "eleven_v4_fast" }],
    });
    const entry = normalizeSharedVoice(weird);
    expect(entry?.useCase).toBe("other");
    expect(entry?.previewUrl).toBe("");
    expect(entry?.v4).toBe(true);
    expect(entry?.v4Fast).toBe(true);

    const legacy = normalizeSharedVoice(
      rawEnV4Voice({
        verified_languages: [{ language: "en", model_id: "eleven_multilingual_v2" }],
      }),
    );
    expect(legacy?.v4).toBe(false);
  });
});

describe("syncVoiceCatalog & openVoiceLibrary", () => {
  test("paginates until exhaustion, deduplicates voices, filters English only, and writes atomically", async () => {
    const dir = tempDir();
    const cacheFile = join(dir, "voices", "shared-en.json");
    const pages = [
      {
        has_more: true,
        voices: [
          rawEnV4Voice({ voice_id: "en_a", name: "Alpha" }),
          rawEnV4Voice({ voice_id: "vi_skip", language: "vi", name: "Vietnamese" }),
        ],
      },
      {
        has_more: false,
        voices: [
          rawEnV4Voice({ voice_id: "en_a", name: "Alpha Duplicate" }),
          rawEnV4Voice({
            voice_id: "en_b",
            name: "Beta Legacy",
            verified_languages: [{ language: "en", model_id: "eleven_turbo_v2_5" }],
          }),
        ],
      },
    ];

    const result = await syncVoiceCatalog({
      cacheFile,
      apiKey: "gv_test_secret_123",
      apiBase: "https://api.genvoice.pro/v1",
      fetchImpl: async (url) => {
        const p = Number(new URL(String(url)).searchParams.get("page") ?? "0");
        return new Response(JSON.stringify(pages[p] ?? { has_more: false, voices: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      concurrency: 1,
    });

    expect(result.totalEnglish).toBe(2);
    expect(result.totalEnglishV4).toBe(1);
    expect(result.voices.map((v) => v.id)).toEqual(["en_a", "en_b"]);
    expect(existsSync(cacheFile)).toBe(true);
    expect(JSON.parse(readFileSync(cacheFile, "utf8")).voices).toHaveLength(2);
  });

  test("retries transient 429 and timeout errors, and redacts API key from upstream errors", async () => {
    const dir = tempDir();
    let attempts = 0;

    const ok = await syncVoiceCatalog({
      cacheFile: join(dir, "shared-en.json"),
      apiKey: "gv_secret_999",
      fetchImpl: async () => {
        attempts++;
        if (attempts === 1)
          return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
        return new Response(
          JSON.stringify({ has_more: false, voices: [rawEnV4Voice({ voice_id: "en_retry" })] }),
          { status: 200 },
        );
      },
      concurrency: 1,
      retryDelayMs: 1,
    });
    expect(attempts).toBe(2);
    expect(ok.voices.map((v) => v.id)).toEqual(["en_retry"]);

    const failAttempt = syncVoiceCatalog({
      cacheFile: join(dir, "fail.json"),
      apiKey: "gv_secret_999",
      fetchImpl: async () =>
        new Response("Invalid token gv_secret_999 for endpoint", { status: 401 }),
      concurrency: 1,
      retryDelayMs: 1,
    });
    await expect(failAttempt).rejects.toThrow(/Shared voices API 401.*\[redacted\]/);
    await expect(failAttempt).rejects.not.toThrow(/gv_secret_999/);
  });

  test("propagates batch errors, stops duplicate-page loops, ignores speculative overshoot errors, and trims API keys", async () => {
    const dir = tempDir();

    await expect(
      syncVoiceCatalog({
        cacheFile: join(dir, "bad-400.json"),
        env: { GENVOICE_API_KEY: "gv_400" },
        concurrency: 2,
        maxRetries: 0,
        fetchImpl: async (url) => {
          const p = Number(new URL(String(url)).searchParams.get("page") ?? "0");
          if (p === 0) {
            return new Response(
              JSON.stringify({ has_more: true, voices: [rawEnV4Voice({ voice_id: "p0" })] }),
              { status: 200 },
            );
          }
          return new Response("Invalid query", { status: 400 });
        },
      }),
    ).rejects.toThrow(/Shared voices API 400/);

    let repeatCalls = 0;
    const repeated = await syncVoiceCatalog({
      cacheFile: join(dir, "repeat.json"),
      env: { GENVOICE_API_KEY: "gv_rep" },
      concurrency: 2,
      maxPages: 50,
      maxRetries: 0,
      fetchImpl: async () => {
        repeatCalls++;
        return new Response(
          JSON.stringify({ has_more: true, voices: [rawEnV4Voice({ voice_id: "same_voice" })] }),
          { status: 200 },
        );
      },
    });
    expect(repeatCalls).toBeLessThanOrEqual(4);
    expect(repeated.truncated).toBe(true);

    const overshootOk = await syncVoiceCatalog({
      cacheFile: join(dir, "overshoot.json"),
      env: { GENVOICE_API_KEY: "gv_over" },
      concurrency: 3,
      maxRetries: 0,
      fetchImpl: async (url) => {
        const p = Number(new URL(String(url)).searchParams.get("page") ?? "0");
        if (p === 0)
          return new Response(
            JSON.stringify({ has_more: true, voices: [rawEnV4Voice({ voice_id: "o_0" })] }),
          );
        if (p === 1)
          return new Response(
            JSON.stringify({ has_more: false, voices: [rawEnV4Voice({ voice_id: "o_1" })] }),
          );
        return new Response("Speculative tail failure", { status: 500 });
      },
    });
    expect(overshootOk.truncated).toBe(false);
    expect(overshootOk.voices.map((v) => v.id)).toEqual(["o_0", "o_1"]);

    const cfg = resolveProviderConfig(
      {},
      { ELEVENLABS_API_KEY: "   ", GENVOICE_API_KEY: "gv_ok " },
    );
    expect(cfg.apiKey).toBe("gv_ok");
  });

  test("resets stale diskCache on corrupt file and does not storm ensureWarm after cold error", async () => {
    const dir = tempDir();
    const corruptPath = join(dir, "corrupt.json");
    writeFileSync(
      corruptPath,
      JSON.stringify({
        version: 1,
        provider: "genvoice",
        syncedAt: "2026-11-15T00:00:00.000Z",
        totalScanned: 1,
        totalEnglish: 1,
        totalEnglishV4: 1,
        truncated: false,
        voices: [{ id: "valid_1", name: "Valid Voice", language: "en", previewUrl: null }],
      }),
    );
    const lib = openVoiceLibrary({ cacheFile: corruptPath, env: {}, autoSync: false });
    expect(lib.state().status).toBe("ready");
    writeFileSync(corruptPath, "{broken-json");
    expect(lib.state().status).toBe("idle");
    expect(JSON.parse(lib.payloadJson()).voices).toEqual([]);

    let fetchCount = 0;
    const cold = openVoiceLibrary({
      cacheFile: join(dir, "cold.json"),
      env: { GENVOICE_API_KEY: "gv_storm" },
      autoSync: true,
      maxRetries: 0,
      fetchImpl: async () => {
        fetchCount++;
        return new Response("upstream down", { status: 503 });
      },
    });
    cold.ensureWarm();
    await cold.waitForSync().catch(() => {});
    cold.ensureWarm();
    expect(fetchCount).toBe(1);
    expect(cold.state().status).toBe("error");
  });

  test("selectVoicesFromIndex matches filterAndSortVoices across all sort keys, leaves, filters, and queries", () => {
    const v = (overrides = {}) => ({
      id: "id_1",
      name: "Voice One",
      category: "professional",
      useCase: "narrative_story",
      gender: "male",
      age: "young",
      accent: "american",
      descriptive: "calm",
      description: "Clear warm narrator.",
      previewUrl: "https://storage.googleapis.com/example/a.mp3",
      v4: true,
      v4Post: true,
      v4Turbo: true,
      v4Fast: false,
      rate: 1,
      free: true,
      usage1y: 5000,
      usage7d: 500,
      clones: 20,
      likes: 10,
      featured: false,
      addedAt: 1750000000,
      ...overrides,
    });
    const sample = [
      v({
        id: "v_narrator",
        name: "Test Narrator",
        useCase: "narrative_story",
        usage1y: 90000,
        clones: 100,
      }),
      v({
        id: "v_clara",
        name: "Clara",
        useCase: "conversational",
        category: "high_quality",
        gender: "female",
        accent: "british",
        v4Post: false,
        rate: 2,
        free: false,
        usage1y: 45000,
        usage7d: 8000,
        clones: 250,
      }),
      v({
        id: "v_legacy",
        name: "Old Guard",
        useCase: "informative_educational",
        age: "old",
        accent: "australian",
        v4: false,
        v4Post: false,
        v4Turbo: false,
        usage1y: 120000,
        addedAt: 1720000000,
      }),
      v({
        id: "v_fast",
        name: "Zippy",
        useCase: "",
        gender: "neutral",
        accent: "indian",
        v4Fast: true,
        usage7d: 9500,
        clones: 5,
        addedAt: 1760000000,
      }),
    ];
    const favorites = [voiceStarId("v_clara"), voiceStarId("v_narrator")];
    const sorts = ["usage1y", "trending", "clones", "newest", "name"];
    const leaves = [ALL, "fav", "narrative_story", "conversational", "other"];
    for (const { filters, query } of [
      { filters: DEFAULT_VOICE_FILTERS, query: "" },
      { filters: { ...DEFAULT_VOICE_FILTERS, v4Mode: "all" }, query: "" },
      { filters: { ...DEFAULT_VOICE_FILTERS, v4Mode: "all", gender: "male" }, query: "narr" },
      { filters: DEFAULT_VOICE_FILTERS, query: "clar brit" },
      { filters: DEFAULT_VOICE_FILTERS, query: "v_narrator" },
      { filters: DEFAULT_VOICE_FILTERS, query: "zzzz_nomatch" },
    ]) {
      const index = buildVoiceUseCaseIndex(sample, filters, query);
      for (const sort of sorts) {
        const sortedFilters = { ...filters, sort };
        for (const leaf of leaves) {
          expect(
            selectVoicesFromIndex(sample, index, leaf, sort, favorites).map((x) => x.id),
          ).toEqual(
            filterAndSortVoices(sample, leaf, query, sortedFilters, favorites).map((x) => x.id),
          );
        }
      }
    }
    expect(selectVoicesFromIndex(sample, EMPTY_VOICE_USE_CASE_INDEX, ALL, "usage1y", [])).toEqual(
      [],
    );
  });
});
