import { describe, expect, test } from "bun:test";

import {
  createAudioSearchIndex,
  normalizeSearchText,
  searchAudioDocuments,
  stemAudioWord,
} from "../app/sound/audio-search.ts";
import {
  ALL,
  filterAndSortLibrary,
  prepareLibraryNavState,
  selectLibraryView,
} from "../app/sound/library-view.ts";
import { buildKitRows } from "../app/sound/sound-kit-view.ts";
import {
  buildVoiceUseCaseIndex,
  DEFAULT_VOICE_FILTERS,
  filterAndSortVoices,
  selectVoicesFromIndex,
  voiceFacetOptions,
} from "../app/sound/voice-library-view.ts";

describe("audio-search engine", () => {
  test("BM25F field weighting ranks title matches above id, category, description, and source matches", () => {
    const docs = [
      {
        id: "src-hit",
        title: "Ambient Texture",
        category: "ambience",
        description: "Soft room tone",
        source: "whoosh-pack",
      },
      {
        id: "desc-hit",
        title: "Quick Camera Move",
        category: "transitions",
        description: "Fast air whoosh across lens",
        source: "mixkit",
      },
      {
        id: "title-hit",
        title: "Fast Air Whoosh",
        category: "transitions",
        description: "Quick camera transition",
        source: "mixkit",
      },
      {
        id: "exact-title",
        title: "Whoosh",
        category: "transitions",
        description: "Clean transition",
        source: "mixkit",
      },
    ];

    const results = searchAudioDocuments(docs, "whoosh", (d) => d);
    expect(results.map((r) => r.item.id)).toEqual([
      "exact-title",
      "title-hit",
      "desc-hit",
      "src-hit",
    ]);
    expect(results[0].score).toBeGreaterThan(results[1].score);
    expect(results[1].score).toBeGreaterThan(results[2].score);
    expect(results[2].score).toBeGreaterThan(results[3].score);
  });

  test("handles Damerau-Levenshtein typo tolerance for whosh -> whoosh and fotstep -> footstep/footsteps", () => {
    const docs = [
      { id: "a", title: "Fast Air Whoosh", category: "transitions" },
      { id: "b", title: "Gravel Footstep", category: "footsteps" },
      { id: "c", title: "Stone Footsteps", category: "footsteps" },
      { id: "d", title: "Heavy Impact", category: "impacts" },
      { id: "e", title: "Glass Shatter", category: "foley" },
    ];

    const whoshHits = searchAudioDocuments(docs, "whosh", (d) => d);
    expect(whoshHits.map((r) => r.item.id)).toEqual(["a"]);

    const fotstepHits = searchAudioDocuments(docs, "fotstep", (d) => d);
    expect(fotstepHits.map((r) => r.item.id)).toContain("b");
    expect(fotstepHits.map((r) => r.item.id)).toContain("c");
    expect(fotstepHits.map((r) => r.item.id)).not.toContain("e");

    const transposeHits = searchAudioDocuments(docs, "ipmact", (d) => d);
    expect(transposeHits.map((r) => r.item.id)).toEqual(["d"]);
  });

  test("expands audio domain synonyms: boom -> impact/explosion and woosh -> whoosh while keeping exact hits first", () => {
    const docs = [
      { id: "impact", title: "Heavy Impact Hit", category: "impacts" },
      { id: "explosion", title: "Massive Explosion", category: "explosions" },
      { id: "boom-exact", title: "Sub Boom", category: "impacts" },
      { id: "whoosh", title: "Cinematic Whoosh", category: "transitions" },
      { id: "bird", title: "Forest Bird Chirp", category: "nature" },
    ];

    const boomHits = searchAudioDocuments(docs, "boom", (d) => d);
    expect(boomHits[0].item.id).toBe("boom-exact");
    expect(boomHits.map((r) => r.item.id)).toContain("impact");
    expect(boomHits.map((r) => r.item.id)).toContain("explosion");
    expect(boomHits.map((r) => r.item.id)).not.toContain("bird");

    const wooshHits = searchAudioDocuments(docs, "woosh", (d) => d);
    expect(wooshHits.map((r) => r.item.id)).toEqual(["whoosh"]);
  });

  test("stems English audio words cleanly (steps -> step, clicking -> click)", () => {
    expect(stemAudioWord("steps")).toBe("step");
    expect(stemAudioWord("clicking")).toBe("click");
    expect(stemAudioWord("whooshes")).toBe("whoosh");

    const docs = [
      { id: "step", title: "Wood Step", category: "foley" },
      { id: "click", title: "Soft UI Click", category: "clicks" },
      { id: "rain", title: "Gentle Rain", category: "nature" },
    ];

    expect(searchAudioDocuments(docs, "steps", (d) => d).map((r) => r.item.id)).toEqual(["step"]);
    expect(searchAudioDocuments(docs, "clicking", (d) => d).map((r) => r.item.id)).toEqual([
      "click",
    ]);
  });

  test("supports anchored compact word-start matching (footstep <-> foot step) and Vietnamese diacritics", () => {
    expect(normalizeSearchText("Tiếng bước chân")).toBe("tieng buoc chan");
    expect(normalizeSearchText("Đập cửa mạnh")).toBe("dap cua manh");

    const docs = [
      { id: "joined", title: "Gravel Footstep", category: "foley" },
      { id: "split", title: "Foot Step on Dirt", category: "foley" },
      { id: "vn-diacritics", title: "Tiếng bước chân trên đá", category: "foley" },
      { id: "vn-ascii", title: "Dap Cua Go", category: "foley" },
      { id: "unanchored", title: "Xyzfootstepish", category: "foley" },
    ];

    const splitQuery = searchAudioDocuments(docs, "foot step", (d) => d).map((r) => r.item.id);
    expect(splitQuery).toContain("split");
    expect(splitQuery).toContain("joined");
    expect(splitQuery[0]).toBe("split");

    const joinedQuery = searchAudioDocuments(docs, "footstep", (d) => d).map((r) => r.item.id);
    expect(joinedQuery).toContain("joined");
    expect(joinedQuery).toContain("split");
    expect(joinedQuery).not.toContain("unanchored");

    const vnAsciiQuery = searchAudioDocuments(docs, "tieng buoc chan", (d) => d).map(
      (r) => r.item.id,
    );
    expect(vnAsciiQuery).toEqual(["vn-diacritics"]);

    const vnDiacriticQuery = searchAudioDocuments(docs, "đập cửa", (d) => d).map((r) => r.item.id);
    expect(vnDiacriticQuery).toEqual(["vn-ascii"]);
  });

  test("falls back to partial matches for 3+ term queries when no full match exists and prefers full matches when present", () => {
    const docs = [
      { id: "three-of-four", title: "Cinematic Dark Horror Drone", category: "horror" },
      { id: "one-of-four", title: "Dark Room Tone", category: "ambience" },
      { id: "unrelated", title: "Bright Coin Pickup", category: "ui" },
    ];

    const partial = searchAudioDocuments(docs, "cinematic dark horror dragon", (d) => d);
    expect(partial.map((r) => r.item.id)).toEqual(["three-of-four"]);
    expect(partial[0].matchedTerms).toBe(3);
    expect(partial[0].totalTerms).toBe(4);

    const withFull = [
      ...docs,
      { id: "all-four", title: "Cinematic Dark Horror Dragon Roar", category: "horror" },
    ];
    const strict = searchAudioDocuments(withFull, "cinematic dark horror dragon", (d) => d);
    expect(strict.map((r) => r.item.id)).toEqual(["all-four"]);
  });

  test("returns strict 0 results for unrelated, empty, or punctuation-only queries", () => {
    const index = createAudioSearchIndex(
      [
        { id: "a", title: "Fast Air Whoosh", category: "transitions", description: "Camera swipe" },
        { id: "b", title: "Heavy Wooden Door Slam", category: "foley", description: "Loud shut" },
      ],
      (d) => d,
    );

    expect(index.search("qwertyuiop")).toEqual([]);
    expect(index.search("zzzzzz unrelated xylophone")).toEqual([]);
    expect(index.search("")).toEqual([]);
    expect(index.search("   ")).toEqual([]);
    expect(index.search("---!!!")).toEqual([]);
  });
});

describe("integrated audio search surfaces", () => {
  test("library-view ranks by BM25F score when searching and preserves default sort on empty query", () => {
    const items = [
      {
        name: "film-camera-move",
        title: "Camera Move",
        for: "Fast air whoosh transition",
        kind: "sfx",
        category: "transitions",
        source: "film",
        seconds: 0.6,
      },
      {
        name: "mixkit-whoosh-clean",
        title: "Whoosh",
        for: "Air pass-by",
        kind: "sfx",
        category: "transitions",
        source: "mixkit",
        seconds: 0.5,
      },
      {
        name: "mixkit-explosion",
        title: "Massive Explosion",
        for: "Cinematic blast",
        kind: "sfx",
        category: "impacts",
        source: "mixkit",
        seconds: 1.8,
      },
    ];

    const emptyPrepared = prepareLibraryNavState({
      items,
      favs: [],
      source: ALL,
      query: "",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(emptyPrepared.matchedScores).toBeNull();
    const emptyView = selectLibraryView(emptyPrepared, {
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
    });
    expect(emptyView.shown.map((x) => x.name)).toEqual([
      "film-camera-move",
      "mixkit-explosion",
      "mixkit-whoosh-clean",
    ]);

    const searchPrepared = prepareLibraryNavState({
      items,
      favs: [],
      source: ALL,
      query: "whoosh",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(searchPrepared.matchedScores).not.toBeNull();
    const searchView = selectLibraryView(searchPrepared, {
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
    });
    expect(searchView.shown.map((x) => x.name)).toEqual([
      "mixkit-whoosh-clean",
      "film-camera-move",
    ]);

    const typoView = filterAndSortLibrary({
      items,
      favs: [],
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
      query: "whosh",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(typoView.shown.map((x) => x.name)).toEqual([
      "mixkit-whoosh-clean",
      "film-camera-move",
    ]);

    const synView = filterAndSortLibrary({
      items,
      favs: [],
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
      query: "boom",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(synView.shown.map((x) => x.name)).toEqual(["mixkit-explosion"]);

    const kitItems = {
      "film-camera-move": {
        displayName: "Zack Signature Whip",
        tags: ["zack-intro", "signature"],
        note: "opener transition",
      },
      "mixkit-whoosh-clean": {
        displayName: "",
        tags: [],
        note: "mentioned zack signature whip in note",
      },
    };
    const byRenamed = filterAndSortLibrary({
      items,
      favs: [],
      kitItems,
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
      query: "Zack Signature Whip",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(byRenamed.shown[0].name).toBe("film-camera-move");

    const byOriginalStillWorks = filterAndSortLibrary({
      items,
      favs: [],
      kitItems,
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
      query: "Camera Move",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(byOriginalStillWorks.shown.map((x) => x.name)).toEqual(["film-camera-move"]);

    const byCustomTag = filterAndSortLibrary({
      items,
      favs: [],
      kitItems,
      nav: { group: "sfx", leaf: ALL },
      source: ALL,
      query: "zack-intro",
      kindOf: (x) => x.kind ?? "sfx",
    });
    expect(byCustomTag.shown.map((x) => x.name)).toEqual(["film-camera-move"]);
  });

  test("sound-kit-view ranks search hits by BM25F relevance while keeping pass items sunk at the bottom", () => {
    const library = [
      {
        name: "sfx-note-whoosh",
        title: "Camera Cut",
        for: "Subtle cut",
        kind: "sfx",
        category: "whoosh",
        source: "mixkit",
        seconds: 0.4,
      },
      {
        name: "sfx-title-whoosh",
        title: "Whoosh",
        for: "Crisp whip",
        kind: "sfx",
        category: "whoosh",
        source: "mixkit",
        seconds: 0.4,
      },
      {
        name: "sfx-pass-whoosh",
        title: "Whoosh",
        for: "Exact title but passed",
        kind: "sfx",
        category: "whoosh",
        source: "mixkit",
        seconds: 0.4,
      },
    ];
    const kitState = {
      version: 1,
      abSlots: [],
      decisions: [],
      items: {
        "sfx-note-whoosh": {
          id: "sfx-note-whoosh",
          category: "whoosh",
          status: "core",
          rating: 5,
          tags: ["air"],
          note: "quick whoosh layer",
          elo: 1800,
          wins: 5,
          losses: 0,
          picks: 10,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        "sfx-title-whoosh": {
          id: "sfx-title-whoosh",
          category: "whoosh",
          status: "core",
          rating: 1,
          tags: [],
          note: "",
          elo: 1400,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        "sfx-pass-whoosh": {
          id: "sfx-pass-whoosh",
          category: "whoosh",
          status: "pass",
          rating: 0,
          tags: [],
          note: "",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T09:00:00Z",
        },
      },
    };

    const coreDefault = buildKitRows({
      library,
      kitState,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(coreDefault.map((r) => r.id)).toEqual(["sfx-note-whoosh", "sfx-title-whoosh"]);

    const coreSearch = buildKitRows({
      library,
      kitState,
      tab: "core",
      category: "all",
      query: "whoosh",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(coreSearch.map((r) => r.id)).toEqual(["sfx-title-whoosh", "sfx-note-whoosh"]);

    const popularTypoSearch = buildKitRows({
      library,
      kitState,
      tab: "popular",
      category: "all",
      query: "whosh",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(popularTypoSearch.map((r) => r.id)).toEqual([
      "sfx-title-whoosh",
      "sfx-note-whoosh",
      "sfx-pass-whoosh",
    ]);
  });

  test("voice-library-view ranks voice matches by BM25F score, supports typos, and preserves exact voiceId priority", () => {
    const makeVoice = (overrides) => ({
      id: "v_default",
      name: "Default",
      category: "professional",
      useCase: "narrative_story",
      gender: "male",
      age: "middle_aged",
      accent: "american",
      descriptive: "calm",
      description: "Clear speaker.",
      previewUrl: "https://example.com/a.mp3",
      v4: true,
      v4Post: true,
      v4Turbo: true,
      v4Fast: false,
      rate: 1,
      free: true,
      usage1y: 1000,
      usage7d: 100,
      clones: 10,
      likes: 5,
      featured: false,
      addedAt: 1750000000,
      ...overrides,
    });

    const voices = [
      makeVoice({
        id: "AbCdEf1234567890",
        name: "Marcus",
        description: "Sounds like Atlas in epic documentaries.",
        usage1y: 500000,
      }),
      makeVoice({
        id: "ZyXwVu0987654321",
        name: "Atlas",
        description: "Warm narrator.",
        usage1y: 2000,
      }),
      makeVoice({
        id: "v_british_narrator",
        name: "Arthur",
        accent: "british",
        descriptive: "deep",
        description: "British documentary storyteller.",
        usage1y: 8000,
      }),
    ];

    const byName = filterAndSortVoices(voices, ALL, "atlas", DEFAULT_VOICE_FILTERS, []);
    expect(byName.map((v) => v.id)).toEqual(["ZyXwVu0987654321", "AbCdEf1234567890"]);

    const idx = buildVoiceUseCaseIndex(voices, DEFAULT_VOICE_FILTERS, "atlas");
    expect(
      selectVoicesFromIndex(voices, idx, ALL, "usage1y", []).map((v) => v.id),
    ).toEqual(["ZyXwVu0987654321", "AbCdEf1234567890"]);

    const byTypo = filterAndSortVoices(voices, ALL, "britsh", DEFAULT_VOICE_FILTERS, []);
    expect(byTypo.map((v) => v.id)).toEqual(["v_british_narrator"]);

    const byExactId = filterAndSortVoices(
      voices,
      ALL,
      "AbCdEf1234567890",
      DEFAULT_VOICE_FILTERS,
      [],
    );
    expect(byExactId.map((v) => v.id)).toEqual(["AbCdEf1234567890"]);

    const byMidId = filterAndSortVoices(voices, ALL, "567890", DEFAULT_VOICE_FILTERS, []);
    expect(byMidId.map((v) => v.id)).toEqual(["AbCdEf1234567890"]);

    const facets = voiceFacetOptions(voices, ALL, DEFAULT_VOICE_FILTERS, [], "britsh");
    expect(facets.total).toBe(1);
    expect(facets.accents).toEqual([{ id: "british", title: "British", count: 1 }]);
  });
});
