import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

import { createApi } from "../src/api.mjs";
import { openFavorites } from "../src/favorites.mjs";
import { normalizeSharedVoice, openVoiceLibrary } from "../src/voice-library.mjs";

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-lib-api-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

const rawEnVoice = (id, name = "Alpha") => ({
  voice_id: id,
  name,
  category: "professional",
  use_case: "narrative_story",
  language: "en",
  accent: "american",
  gender: "male",
  age: "middle_aged",
  descriptive: "calm",
  description: "Steady voice.",
  preview_url: "https://storage.googleapis.com/eleven-public-prod/premade/sample.mp3",
  rate: 1,
  free_users_allowed: true,
  usage_character_count_1y: 5000,
  usage_character_count_7d: 200,
  cloned_by_count: 10,
  liked_by_count: 5,
  featured: false,
  date_unix: 1750000000,
  verified_languages: [{ language: "en", model_id: "eleven_v4" }],
});

const makeHarness = (dir, voiceLibrary) => {
  const film = {
    PROJECT: dir,
    PUBLIC: join(dir, "public"),
    ASSETS: join(dir, "assets"),
    LITE: join(dir, "lite"),
    WORK: join(dir, "work"),
    RENDERS: join(dir, "renders"),
    EDIT: join(dir, "edit.json"),
    VOICE_MAP: join(dir, "voice_map.json"),
    favoritesDir: join(dir, "favorites"),
    sound: null,
    voice: null,
    lessonFiles: null,
    grades: null,
    readChoices: () => ({}),
    choose: () => {},
    shotComments: () => [],
    trials: () => null,
    notes: {
      list: () => [],
      add: () => ({}),
      edit: () => ({}),
      remove: () => ({}),
      restore: () => ({}),
      flush: () => {},
    },
    readEdit: () => ({}),
    timeline: () => ({}),
    openRead: () => {
      throw new Error("unused");
    },
  };
  const page = { dir, html: () => "<html><head></head><body></body></html>", error: () => null };
  const lessons = {
    list: () => [],
    read: () => ({ error: "none" }),
    write: () => ({ error: "none" }),
    create: () => ({ error: "none" }),
  };
  const favorites = openFavorites(join(dir, "favorites", "default.json"));
  return createApi(film, {
    page,
    events: new Set(),
    send: () => {},
    lessons,
    voiceLibrary,
    favorites,
  });
};

describe("/api/voice/library routes", () => {
  test("GET serves ETag 304, ?meta=1 omits voices array, and br compresses large payloads", async () => {
    const dir = tempDir();
    const cacheFile = join(dir, "shared-en.json");
    const voices = Array.from({ length: 120 }, (_, i) =>
      normalizeSharedVoice(rawEnVoice(`v_br_${i}`, `Voice ${i}`)),
    );
    writeFileSync(
      cacheFile,
      JSON.stringify({
        version: 1,
        syncedAt: "2026-11-15T00:00:00.000Z",
        totalScanned: 120,
        totalEnglish: 120,
        totalEnglishV4: 120,
        source: "genvoice",
        voices,
      }),
    );

    let releaseSync;
    const syncGate = new Promise((r) => {
      releaseSync = r;
    });
    const voiceLibrary = openVoiceLibrary({
      cacheFile,
      env: { GENVOICE_API_KEY: "gv_key" },
      autoSync: false,
      fetchImpl: async () => {
        await syncGate;
        return new Response(JSON.stringify({ has_more: false, voices: [] }), { status: 200 });
      },
    });
    const api = makeHarness(dir, voiceLibrary);

    const res1 = await api.request("/api/voice/library");
    expect(res1.status).toBe(200);
    const etag = res1.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(
      (await api.request("/api/voice/library", { headers: { "if-none-match": etag } })).status,
    ).toBe(304);

    const metaRes = await api.request("/api/voice/library?meta=1");
    const meta = await metaRes.json();
    expect("voices" in meta).toBe(false);
    expect(meta.totalEnglishV4).toBe(120);

    const brRes = await api.request("/api/voice/library", { headers: { "accept-encoding": "br" } });
    expect(brRes.headers.get("content-encoding")).toBe("br");
    const brBody = JSON.parse(
      brotliDecompressSync(Buffer.from(await brRes.arrayBuffer())).toString("utf8"),
    );
    expect(brBody.voices).toHaveLength(120);

    await api.request("/api/voice/library/sync", { method: "POST" });
    const syncingBr = await api.request("/api/voice/library", {
      headers: { "accept-encoding": "br" },
    });
    expect(syncingBr.headers.get("cache-control")).toBe("no-store");
    expect(syncingBr.headers.get("content-encoding")).toBe("br");
    releaseSync();
    await voiceLibrary.waitForSync();
  });

  test("POST /sync returns 400 without key, and ?meta=1 does not trigger ensureWarm or cold retry storm", async () => {
    const dir = tempDir();
    const noKey = makeHarness(
      dir,
      openVoiceLibrary({ cacheFile: join(dir, "missing.json"), env: {}, autoSync: false }),
    );
    expect((await noKey.request("/api/voice/library/sync", { method: "POST" })).status).toBe(400);

    let fetchCount = 0;
    const voiceLibrary = openVoiceLibrary({
      cacheFile: join(dir, "cold-empty.json"),
      env: { GENVOICE_API_KEY: "gv_storm" },
      autoSync: true,
      maxRetries: 0,
      fetchImpl: async () => {
        fetchCount++;
        return new Response("upstream unavailable", { status: 503 });
      },
    });
    const api = makeHarness(dir, voiceLibrary);

    await api.request("/api/voice/library?meta=1");
    expect(fetchCount).toBe(0);

    await api.request("/api/voice/library");
    await voiceLibrary.waitForSync().catch(() => {});
    expect(fetchCount).toBe(1);

    await api.request("/api/voice/library?meta=1");
    await api.request("/api/voice/library");
    expect(fetchCount).toBe(1);
    expect(voiceLibrary.state().status).toBe("error");
  });
});
