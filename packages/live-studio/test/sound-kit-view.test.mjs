import { describe, expect, test } from "bun:test";

import {
  buildClipAlternativeOrder,
  buildKitRows,
  buildLibraryVoteRows,
  buildPopularPool,
  collectAvailableTags,
  computeCategoryCounts,
  countCustomViewRows,
  groupKitRows,
  inferClipKitCategory,
  inferLibraryKitCategory,
  isKitHotkeyBlockedTarget,
  isKitRowDragStartTarget,
  isSoundKitModalFallbackTarget,
  nextFocusAfterTriage,
  notePlaceholderForCategory,
  resolveKitTargetRowId,
  shouldInterceptKitKey,
  stepFocusIndex,
  suggestedTagsForCategory,
  toggleAbSlot,
} from "../app/sound/sound-kit-view.ts";

const LIBRARY = [
  {
    name: "whoosh-v1-raw",
    title: "Fast Air Whoosh 1",
    kind: "sfx",
    category: "whoosh",
    source: "mixkit",
    seconds: 0.45,
    family: "whoosh-fast-air",
    variant: 1,
  },
  {
    name: "whoosh-v2-core",
    title: "Fast Air Whoosh 2",
    kind: "sfx",
    category: "whoosh",
    source: "mixkit",
    seconds: 0.48,
    family: "whoosh-fast-air",
    variant: 2,
  },
  {
    name: "whoosh-banned-noise",
    title: "Harsh Wind Whoosh",
    kind: "sfx",
    category: "whoosh",
    source: "freesound",
    seconds: 1.2,
  },
  {
    name: "impact-soft-hit-1",
    title: "Soft Hit Thud",
    kind: "sfx",
    category: "impact",
    source: "sonniss",
    seconds: 0.35,
  },
  {
    name: "pop-clean-click",
    title: "Clean Pop Click",
    kind: "sfx",
    category: "ui",
    source: "kenney",
    seconds: 0.14,
  },
  {
    name: "bgm-tense-pulse",
    title: "Tense Pulse",
    kind: "bgm",
    category: "bgm",
    source: "pixabay",
    seconds: 95,
  },
  {
    name: "mc-wood-step-1",
    title: "Wood Step",
    kind: "mc",
    category: "step",
    source: "minecraft",
    seconds: 0.18,
  },
  {
    name: "mc-tracked-core",
    title: "Plop Orb",
    kind: "mc",
    category: "ui",
    source: "minecraft",
    seconds: 0.22,
  },
  {
    name: "narration-guide",
    title: "Voice Narration Whoosh",
    kind: "sfx",
    category: "whoosh",
    source: "film",
    seconds: 30,
  },
  {
    name: "niche-whale-song",
    title: "Deep Whale Song",
    kind: "sfx",
    category: "animal",
    source: "freesound",
    seconds: 5.5,
  },
];

const KIT_STATE = {
  version: 1,
  abSlots: ["whoosh-v2-core", "pop-clean-click"],
  decisions: [],
  items: {
    "whoosh-v2-core": {
      id: "whoosh-v2-core",
      category: "whoosh",
      status: "core",
      tags: ["tight", "whip"],
      note: "go-to camera whip",
      elo: 1450,
      wins: 1,
      losses: 0,
      picks: 0,
      addedBy: "human",
      updatedAt: "2026-11-24T00:00:00Z",
    },
    "pop-clean-click": {
      id: "pop-clean-click",
      category: "pop-ui",
      status: "core",
      tier: 0,
      tags: ["clean"],
      note: "",
      elo: 1620,
      wins: 3,
      losses: 0,
      picks: 1,
      addedBy: "human",
      updatedAt: "2026-11-24T00:00:00Z",
    },
    "bgm-tense-pulse": {
      id: "bgm-tense-pulse",
      category: "bgm",
      status: "core",
      tier: 0,
      tags: ["tense"],
      note: "",
      elo: 1500,
      wins: 0,
      losses: 0,
      picks: 5,
      addedBy: "human",
      updatedAt: "2026-11-24T00:00:00Z",
    },
    "mc-tracked-core": {
      id: "mc-tracked-core",
      category: "pop-ui",
      status: "core",
      tier: 0,
      tags: [],
      note: "",
      elo: 1500,
      wins: 0,
      losses: 0,
      picks: 2,
      addedBy: "human",
      updatedAt: "2026-11-24T00:00:00Z",
    },
    "missing-old-hit": {
      id: "missing-old-hit",
      category: "impact",
      status: "core",
      tier: 0,
      tags: [],
      note: "",
      elo: 1500,
      wins: 0,
      losses: 0,
      picks: 2,
      addedBy: "human",
      updatedAt: "2026-11-24T00:00:00Z",
    },
    "inbox-older": {
      id: "inbox-older",
      category: "impact",
      status: "inbox",
      tier: 0,
      tags: [],
      note: "",
      elo: 1500,
      wins: 0,
      losses: 0,
      picks: 0,
      addedBy: "ai",
      updatedAt: "2026-11-24T00:01:00Z",
    },
    "inbox-newer": {
      id: "inbox-newer",
      category: "impact",
      status: "inbox",
      tier: 0,
      tags: [],
      note: "",
      elo: 1500,
      wins: 0,
      losses: 0,
      picks: 0,
      addedBy: "ai",
      updatedAt: "2026-11-24T00:05:00Z",
    },
    "whoosh-banned-noise": {
      id: "whoosh-banned-noise",
      category: "whoosh",
      status: "ban",
      tier: 0,
      tags: [],
      note: "too harsh",
      elo: 1420,
      wins: 0,
      losses: 2,
      picks: 0,
      addedBy: "human",
      updatedAt: "2026-11-24T00:01:00Z",
    },
    "ban-newer": {
      id: "ban-newer",
      category: "whoosh",
      status: "ban",
      tier: 0,
      tags: [],
      note: "",
      elo: 1410,
      wins: 0,
      losses: 1,
      picks: 0,
      addedBy: "human",
      updatedAt: "2026-11-24T00:09:00Z",
    },
  },
};

describe("buildKitRows and computeCategoryCounts", () => {
  test("popular pool defaults to curated real studio sounds, supports all/synth/mc toggles, promotes core variant #2 over #1, and sorts real studio ahead of synth", () => {
    const libraryWithBulkAndSynth = [
      ...LIBRARY,
      {
        name: "ear-riser-synth",
        title: "Downlifter Air Fall",
        kind: "sfx",
        category: "riser",
        source: "earshot",
        origin: "synth",
        seconds: 1.5,
      },
      {
        name: "of-riser-bulk",
        title: "OpenFilm Riser Bulk",
        kind: "sfx",
        category: "riser",
        source: "openfilm",
        seconds: 2.1,
      },
      {
        name: "mixkit-riser-real",
        title: "Zebra Tension Riser",
        kind: "sfx",
        category: "riser",
        source: "mixkit",
        seconds: 2.0,
      },
    ];

    const curatedRows = buildKitRows({
      library: libraryWithBulkAndSynth,
      kitState: KIT_STATE,
      tab: "popular",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });

    expect(curatedRows.map((r) => r.id)).toEqual([
      "whoosh-v2-core",
      "bgm-tense-pulse",
      "mixkit-riser-real",
      "pop-clean-click",
      "mc-tracked-core",
    ]);
    expect(curatedRows.some((r) => r.id === "impact-soft-hit-1")).toBe(false);
    expect(curatedRows.some((r) => r.id === "of-riser-bulk")).toBe(false);
    expect(curatedRows.some((r) => r.id === "ear-riser-synth")).toBe(false);
    expect(curatedRows[0].variantCount).toBe(2);
    expect(curatedRows[0].variantIds).toEqual(["whoosh-v1-raw", "whoosh-v2-core"]);
    expect(curatedRows[0].abIndex).toBe(0);
    expect(curatedRows.find((r) => r.id === "pop-clean-click")?.abIndex).toBe(1);

    const allAndSynthRows = buildKitRows({
      library: libraryWithBulkAndSynth,
      kitState: KIT_STATE,
      tab: "popular",
      category: "riser",
      query: "",
      tag: "",
      poolScope: "all",
      includeSynth: true,
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(allAndSynthRows.map((r) => r.id)).toEqual([
      "mixkit-riser-real",
      "of-riser-bulk",
      "ear-riser-synth",
    ]);

    const allOpts = {
      scope: "all",
      includeSynth: false,
      includeMc: false,
      narrationName: "narration-guide",
    };
    const pool = buildPopularPool(LIBRARY, KIT_STATE, allOpts);
    const allIds = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "popular",
      category: "all",
      query: "",
      tag: "",
      poolScope: "all",
      includeMc: false,
      narrationName: "narration-guide",
    }).map((r) => r.id);
    expect(
      buildKitRows({
        library: LIBRARY,
        kitState: KIT_STATE,
        tab: "popular",
        category: "all",
        query: "",
        tag: "",
        poolScope: "all",
        includeMc: false,
        narrationName: "narration-guide",
        popularPool: pool,
      }).map((r) => r.id),
    ).toEqual(allIds);
    expect(computeCategoryCounts(LIBRARY, KIT_STATE, allOpts, pool)).toEqual(
      computeCategoryCounts(LIBRARY, KIT_STATE, allOpts),
    );

    const hyphenTag = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "popular",
      category: "impact",
      query: "",
      tag: "soft-hit",
      poolScope: "all",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(hyphenTag.map((r) => r.id)).toEqual(["impact-soft-hit-1"]);

    const withMc = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "popular",
      category: "all",
      query: "",
      tag: "",
      includeMc: true,
      narrationName: "narration-guide",
    });
    expect(withMc.some((r) => r.id === "mc-wood-step-1")).toBe(true);
  });

  test("pass items sink to the bottom in both inbox and popular tabs while keeping inbox counts unreviewed-only", () => {
    const stateWithPass = {
      ...KIT_STATE,
      items: {
        ...KIT_STATE.items,
        "pass-earlier": {
          id: "pass-earlier",
          category: "impact",
          status: "pass",
          tier: 0,
          tags: [],
          note: "",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-11-24T00:02:00Z",
        },
        "pass-later": {
          id: "pass-later",
          category: "impact",
          status: "pass",
          tier: 0,
          tags: [],
          note: "",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-11-24T00:08:00Z",
        },
        "pop-clean-click": {
          ...KIT_STATE.items["pop-clean-click"],
          status: "pass",
          updatedAt: "2026-11-24T00:03:00Z",
        },
      },
    };

    const inboxRows = buildKitRows({
      library: LIBRARY,
      kitState: stateWithPass,
      tab: "inbox",
      category: "impact",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(inboxRows.map((r) => r.id)).toEqual([
      "inbox-newer",
      "inbox-older",
      "pass-earlier",
      "pass-later",
    ]);

    const popularRows = buildKitRows({
      library: LIBRARY,
      kitState: stateWithPass,
      tab: "popular",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(popularRows.at(-1)?.id).toBe("pop-clean-click");
    expect(popularRows.at(-1)?.status).toBe("pass");

    const counts = computeCategoryCounts(LIBRARY, stateWithPass, {
      scope: "curated",
      narrationName: "narration-guide",
    });
    expect(counts.totals.inbox).toBe(2);
    expect(counts.totals.pass).toBe(3);
    expect(counts.byCategory.impact.inbox).toBe(2);
    expect(counts.byCategory.impact.pass).toBe(2);

    const coreRows = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "core",
      category: "whoosh",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(coreRows[0]?.id).toBe("whoosh-v2-core");
    expect(coreRows[0]?.variantIds).toEqual(["whoosh-v2-core", "whoosh-v1-raw"]);
  });

  test("a grouped Popular Pool card uses the already starred variant", () => {
    const rows = buildKitRows({
      library: [
        {
          name: "card-fan-1",
          title: "Card Fan",
          family: "card-fan",
          variant: 1,
          seconds: 1,
          kind: "sfx",
          category: "foley",
          source: "mixkit",
        },
        {
          name: "card-fan-2",
          title: "Card Fan",
          family: "card-fan",
          variant: 2,
          seconds: 1,
          kind: "sfx",
          category: "foley",
          source: "mixkit",
        },
      ],
      kitState: { version: 1, items: {}, abSlots: [], decisions: [] },
      tab: "popular",
      category: "all",
      query: "",
      tag: "",
      poolScope: "all",
      includeMc: false,
      narrationName: null,
      favoriteIds: new Set(["card-fan-2"]),
    });
    expect(rows.map(({ id, favoriteId }) => [id, favoriteId])).toEqual([
      ["card-fan-1", "card-fan-2"],
    ]);
  });

  test("core tab orders Favorites before Elo, picks and ID, and flags missing library items", () => {
    const core = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: null,
      favoriteIds: new Set(["whoosh-v2-core"]),
    });
    expect(core.map((r) => r.id)).toEqual([
      "whoosh-v2-core",
      "pop-clean-click",
      "bgm-tense-pulse",
      "mc-tracked-core",
      "missing-old-hit",
    ]);
    expect(core[4].missingFromLibrary).toBe(true);
    expect(core[4].durationLabel).toBe("—");

    const byNote = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "core",
      category: "whoosh",
      query: "camera whip",
      tag: "tight",
      includeMc: false,
      narrationName: null,
    });
    expect(byNote.map((r) => r.id)).toEqual(["whoosh-v2-core"]);
  });

  test("inbox and ban tabs sort newest updatedAt first and computeCategoryCounts matches visible totals", () => {
    const inbox = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "inbox",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(inbox.map((r) => r.id)).toEqual(["inbox-newer", "inbox-older"]);

    const banned = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "ban",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(banned.map((r) => r.id)).toEqual(["ban-newer", "whoosh-banned-noise"]);

    const counts = computeCategoryCounts(LIBRARY, KIT_STATE, {
      scope: "all",
      narrationName: "narration-guide",
    });
    expect(counts.totals).toEqual({ inbox: 2, core: 5, pass: 0, ban: 2, popular: 5 });
    expect(counts.byCategory.whoosh).toEqual({ inbox: 0, core: 1, pass: 0, ban: 2, popular: 1 });
    expect(counts.byCategory["pop-ui"]).toEqual({ inbox: 0, core: 2, pass: 0, ban: 0, popular: 2 });
  });
});

describe("triage navigation, A/B slots, category metadata, and keyboard guards", () => {
  test("nextFocusAfterTriage steps forward, falls back to previous on tail, and returns null when last item removed", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(nextFocusAfterTriage(rows, "a")).toBe("b");
    expect(nextFocusAfterTriage(rows, "c")).toBe("b");
    expect(nextFocusAfterTriage([{ id: "only" }], "only")).toBeNull();
    expect(nextFocusAfterTriage([], "a")).toBeNull();
  });

  test("toggleAbSlot adds up to 4, removes existing, replaces slot 4 when full, and ignores unsafe ids", () => {
    expect(toggleAbSlot([], "s1")).toEqual(["s1"]);
    expect(toggleAbSlot(["s1", "s2"], "s1")).toEqual(["s2"]);
    expect(toggleAbSlot(["s1", "s2", "s3", "s4"], "s5")).toEqual(["s1", "s2", "s3", "s5"]);
    expect(toggleAbSlot(["s1"], "../evil")).toEqual(["s1"]);
  });

  test("stepFocusIndex clamps within bounds and starts at tail when stepping up from unset", () => {
    expect(stepFocusIndex(-1, 1, 3)).toBe(0);
    expect(stepFocusIndex(-1, -1, 3)).toBe(2);
    expect(stepFocusIndex(0, -1, 3)).toBe(0);
    expect(stepFocusIndex(2, 1, 3)).toBe(2);
    expect(stepFocusIndex(0, 1, 0)).toBe(-1);
  });

  test("inferClipKitCategory, suggestedTagsForCategory, and notePlaceholderForCategory handle all categories", () => {
    expect(inferClipKitCategory("whoosh-v2-core", "sfx", LIBRARY[1], KIT_STATE)).toBe("whoosh");
    expect(inferClipKitCategory("unknown-bed", "beds", undefined, KIT_STATE)).toBe("bgm");
    expect(inferClipKitCategory("niche-whale-song", "sfx", LIBRARY[9], KIT_STATE)).toBeNull();
    expect(suggestedTagsForCategory("all")).toEqual([]);
    expect(suggestedTagsForCategory("whoosh").length).toBeGreaterThan(0);
    expect(notePlaceholderForCategory("bgm")).not.toBe(notePlaceholderForCategory("whoosh"));
  });

  test("shouldInterceptKitKey never hijacks Enter or Space on buttons/checkboxes/tabs while keeping triage hotkeys and row Space working", () => {
    const fakeEl = (opts) => ({
      tagName: opts.tag ?? "DIV",
      isContentEditable: Boolean(opts.editable),
      hasAttribute: (attr) => (attr === "data-kit-row-focus" ? Boolean(opts.rowFocus) : false),
      closest: (sel) => {
        if (opts.rowFocus && sel.includes("data-kit-row-focus")) return {};
        if (
          sel.includes("button") &&
          ((opts.tag ?? "").toUpperCase() === "BUTTON" ||
            opts.role === "checkbox" ||
            opts.role === "tab" ||
            opts.role === "radio")
        ) {
          return {};
        }
        if (
          sel.includes("alertdialog") &&
          (opts.overlay === "alertdialog" || opts.overlay === "menu")
        ) {
          return {};
        }
        if (sel === '[role="dialog"]' && opts.dialog) {
          return {
            hasAttribute: (attr) => attr === "data-sound-kit-dialog" && opts.dialog === "kit",
          };
        }
        return null;
      },
    });

    const inputEl = fakeEl({ tag: "INPUT" });
    const alertEl = fakeEl({ overlay: "alertdialog" });
    const menuEl = fakeEl({ overlay: "menu" });
    const foreignDlgEl = fakeEl({ tag: "DIV", dialog: "foreign" });
    const kitButton = fakeEl({ tag: "BUTTON", dialog: "kit" });
    const kitCheckbox = fakeEl({ tag: "SPAN", role: "checkbox", dialog: "kit" });
    const kitTab = fakeEl({ tag: "BUTTON", role: "tab", dialog: "kit" });
    const kitRowFocus = fakeEl({ tag: "BUTTON", rowFocus: true, dialog: "kit" });
    const kitContainer = fakeEl({ tag: "DIV", dialog: "kit" });

    expect(isKitHotkeyBlockedTarget(inputEl)).toBe(true);
    expect(isKitHotkeyBlockedTarget(alertEl)).toBe(true);
    expect(isKitHotkeyBlockedTarget(menuEl)).toBe(true);
    expect(isKitHotkeyBlockedTarget(foreignDlgEl)).toBe(true);
    expect(isKitHotkeyBlockedTarget(kitButton)).toBe(false);

    expect(shouldInterceptKitKey(kitButton, "Enter")).toBe(false);
    expect(shouldInterceptKitKey(kitButton, " ")).toBe(false);
    expect(shouldInterceptKitKey(kitCheckbox, " ")).toBe(false);
    expect(shouldInterceptKitKey(kitTab, " ")).toBe(false);
    expect(shouldInterceptKitKey(kitTab, "Enter")).toBe(false);
    expect(shouldInterceptKitKey(kitRowFocus, "Enter")).toBe(false);

    expect(shouldInterceptKitKey(kitRowFocus, " ")).toBe(true);
    expect(shouldInterceptKitKey(kitContainer, " ")).toBe(true);
    expect(shouldInterceptKitKey(kitButton, "k")).toBe(true);
    expect(shouldInterceptKitKey(kitButton, "s")).toBe(true);
    expect(shouldInterceptKitKey(inputEl, "k")).toBe(false);
    expect(shouldInterceptKitKey(alertEl, "k")).toBe(false);
  });

  test("resolveKitTargetRowId extracts owning row id from row element or nested control", () => {
    const rowEl = { getAttribute: (name) => (name === "data-kit-row" ? "bgm-beauty-flow" : null) };
    const childBtn = {
      closest: (sel) => (sel === "[data-kit-row]" ? rowEl : null),
    };
    const outsideEl = { closest: () => null };
    expect(resolveKitTargetRowId(rowEl)).toBe("bgm-beauty-flow");
    expect(resolveKitTargetRowId(childBtn)).toBe("bgm-beauty-flow");
    expect(resolveKitTargetRowId(outsideEl)).toBeNull();
    expect(resolveKitTargetRowId(null)).toBeNull();
  });

  test("isSoundKitModalFallbackTarget fires on dialog shell/close button but defers inside workbench or text inputs", () => {
    const withMatch = (matches) => ({
      closest: (sel) => (matches.some((m) => sel.includes(m)) ? {} : null),
    });
    expect(isSoundKitModalFallbackTarget(null)).toBe(true);
    expect(isSoundKitModalFallbackTarget(withMatch([]))).toBe(true);
    expect(isSoundKitModalFallbackTarget(withMatch(["[data-sound-kit]"]))).toBe(false);
    expect(isSoundKitModalFallbackTarget(withMatch(["input"]))).toBe(false);
    expect(isSoundKitModalFallbackTarget(withMatch(["textarea"]))).toBe(false);
    expect(isSoundKitModalFallbackTarget(withMatch(["contenteditable"]))).toBe(false);
  });

  test("inferLibraryKitCategory maps Minecraft and library categories cleanly with fallbacks", () => {
    expect(
      inferLibraryKitCategory(
        { name: "mc-cave-ambience", kind: "mc", category: "ambience", seconds: 8 },
        "mc",
      ),
    ).toBe("ambience");
    expect(
      inferLibraryKitCategory(
        { name: "mc-sword-sweep", kind: "mc", category: "combat", seconds: 0.4 },
        "mc",
      ),
    ).toBe("impact");
    expect(
      inferLibraryKitCategory(
        { name: "mc-beacon-activate", kind: "mc", category: "magic", seconds: 1.2 },
        "mc",
      ),
    ).toBe("pop-ui");
    expect(
      inferLibraryKitCategory(
        { name: "mc-allay-death", kind: "mc", category: "mobs", seconds: 2.1 },
        "mc",
      ),
    ).toBe("foley-core");
    expect(
      inferLibraryKitCategory(
        { name: "bgm-chill-01", kind: "bgm", category: "electronic", seconds: 120 },
        "bgm",
      ),
    ).toBe("bgm");
  });

  test("buildLibraryVoteRows preserves shuffled/input order for active sounds and sinks passed and banned items to the bottom", () => {
    const mcAllay = {
      name: "mc-allay-death-1",
      title: "Allay · Death",
      kind: "mc",
      category: "mobs",
      source: "minecraft",
      seconds: 3,
      family: "mc-allay-death",
      variant: 1,
    };
    const mcAllay2 = {
      ...mcAllay,
      name: "mc-allay-death-2",
      variant: 2,
    };
    const mcZombie = {
      name: "mc-zombie-hurt",
      title: "Zombie · Hurt",
      kind: "mc",
      category: "mobs",
      source: "minecraft",
      seconds: 1,
    };
    const mcBeacon = {
      name: "mc-beacon-power",
      title: "Beacon · Power",
      kind: "mc",
      category: "magic",
      source: "minecraft",
      seconds: 2,
    };
    const mcBat = {
      name: "mc-bat-idle",
      title: "Bat · Idle",
      kind: "mc",
      category: "mobs",
      source: "minecraft",
      seconds: 1.5,
    };
    const groups = [
      { key: "name:mc-zombie-hurt", primary: mcZombie, variants: [mcZombie] },
      { key: "family:mc-allay-death", primary: mcAllay, variants: [mcAllay, mcAllay2] },
      { key: "name:mc-beacon-power", primary: mcBeacon, variants: [mcBeacon] },
      { key: "name:mc-bat-idle", primary: mcBat, variants: [mcBat] },
    ];
    const kitState = {
      version: 1,
      abSlots: ["mc-beacon-power"],
      decisions: [],
      items: {
        "mc-allay-death-1": {
          id: "mc-allay-death-1",
          category: "foley-core",
          status: "pass",
          tier: 0,
          tags: [],
          note: "",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        "mc-zombie-hurt": {
          id: "mc-zombie-hurt",
          category: "foley-core",
          status: "ban",
          tier: 0,
          tags: [],
          note: "",
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T10:01:00Z",
        },
        "mc-beacon-power": {
          id: "mc-beacon-power",
          category: "pop-ui",
          status: "core",
          tier: 1,
          tags: ["sparkle"],
          note: "nice",
          elo: 1550,
          wins: 1,
          losses: 0,
          picks: 2,
          addedBy: "human",
          updatedAt: "2026-12-01T09:00:00Z",
        },
      },
    };

    const rows = buildLibraryVoteRows({
      groups,
      kitState,
      kindOf: (x) => x.kind ?? "sfx",
      favoriteIds: new Set(["mc-allay-death-2"]),
    });

    expect(rows.map((r) => r.id)).toEqual([
      "mc-beacon-power",
      "mc-bat-idle",
      "mc-allay-death-1",
      "mc-zombie-hurt",
    ]);
    expect(rows[0]?.status).toBe("core");
    expect(rows[0]?.abIndex).toBe(0);
    expect(rows[1]?.status).toBeNull();
    expect(rows[1]?.category).toBe("foley-core");
    expect(rows[2]?.status).toBe("pass");
    expect(rows[2]?.variantCount).toBe(2);
    expect(rows[2]?.favoriteId).toBe("mc-allay-death-2");
    expect(rows[3]?.status).toBe("ban");
  });

  test("isKitRowDragStartTarget allows card body and row title focus button while blocking action controls", () => {
    const fakeTarget = (matches) => ({
      closest: (sel) => (matches.some((m) => sel.includes(m)) ? {} : null),
    });

    expect(isKitRowDragStartTarget(null)).toBe(false);
    expect(isKitRowDragStartTarget(fakeTarget([]))).toBe(true);
    expect(isKitRowDragStartTarget(fakeTarget(["button", "data-kit-row-focus"]))).toBe(true);
    expect(isKitRowDragStartTarget(fakeTarget(["button"]))).toBe(false);
    expect(isKitRowDragStartTarget(fakeTarget(["input"]))).toBe(false);
    expect(isKitRowDragStartTarget(fakeTarget(["textarea"]))).toBe(false);
    expect(isKitRowDragStartTarget(fakeTarget(["menuitem"]))).toBe(false);
    expect(isKitRowDragStartTarget(fakeTarget(["slider"]))).toBe(false);
  });

  test("core tab sorts higher star ratings first (5 down to 0) ahead of Favorites and Elo", () => {
    const ratedState = {
      version: 1,
      abSlots: [],
      decisions: [],
      items: {
        "whoosh-v1-raw": {
          id: "whoosh-v1-raw",
          category: "whoosh",
          status: "core",
          tags: [],
          note: "",
          rating: 2,
          elo: 1800,
          wins: 5,
          losses: 0,
          picks: 10,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        "whoosh-v2-core": {
          id: "whoosh-v2-core",
          category: "whoosh",
          status: "core",
          tags: [],
          note: "",
          rating: 5,
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        "pop-clean-click": {
          id: "pop-clean-click",
          category: "pop-ui",
          status: "core",
          tags: [],
          note: "",
          rating: 4,
          elo: 1500,
          wins: 0,
          losses: 0,
          picks: 0,
          addedBy: "human",
          updatedAt: "2026-12-01T10:00:00Z",
        },
      },
    };

    const rows = buildKitRows({
      library: LIBRARY,
      kitState: ratedState,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
      favoriteIds: new Set(["whoosh-v1-raw"]),
    });

    expect(rows.map((r) => [r.id, r.rating])).toEqual([
      ["whoosh-v2-core", 5],
      ["pop-clean-click", 4],
      ["whoosh-v1-raw", 2],
    ]);
  });

  test("buildClipAlternativeOrder supports unlimited options, dedupes, and keeps slot order stable across switches", () => {
    const ten = Array.from({ length: 10 }, (_, idx) => `whoosh-${idx + 1}`);
    const initial = buildClipAlternativeOrder(ten[0], [ten[0], ...ten.slice(1), ten[3]]);
    expect(initial).toEqual(ten);

    const switched = buildClipAlternativeOrder(
      ten[4],
      ten.filter((id) => id !== ten[4]),
      initial,
    );
    expect(switched).toEqual(ten);

    const trimmedAndAdded = buildClipAlternativeOrder(
      ten[4],
      ["whoosh-1", "whoosh-11"],
      switched,
    );
    expect(trimmedAndAdded).toEqual(["whoosh-1", "whoosh-5", "whoosh-11"]);
  });

  test("displayName rename, custom multi-tag search, sortBy modes, groupKitRows, countCustomViewRows, and collectAvailableTags", () => {
    const richState = {
      version: 1,
      abSlots: [],
      decisions: [],
      customViews: [
        {
          id: "view-signature",
          name: "Signature Moves",
          icon: "🌪️",
          scope: "core",
          tags: ["zack-cut"],
          categories: [],
          sources: [],
          minRating: 4,
          groupMode: "none",
          sortBy: "stars-desc",
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
      ],
      items: {
        "whoosh-v2-core": {
          id: "whoosh-v2-core",
          displayName: "Zack Hero Whip",
          category: "whoosh",
          status: "core",
          rating: 5,
          tags: ["zack-cut", "transition"],
          note: "opener",
          elo: 1520,
          wins: 2,
          losses: 0,
          picks: 12,
          lastUsedAt: "2026-12-02T01:00:00Z",
          addedBy: "human",
          updatedAt: "2026-12-02T01:00:00Z",
        },
        "pop-clean-click": {
          id: "pop-clean-click",
          displayName: "",
          category: "pop-ui",
          status: "core",
          rating: 2,
          tags: ["badge"],
          note: "note mentions zack hero whip",
          elo: 1700,
          wins: 5,
          losses: 0,
          picks: 3,
          lastUsedAt: "2026-12-01T01:00:00Z",
          addedBy: "human",
          updatedAt: "2026-12-01T01:00:00Z",
        },
        "bgm-tense-pulse": {
          id: "bgm-tense-pulse",
          displayName: "Alpha Bed",
          category: "bgm",
          status: "core",
          rating: 4,
          tags: [],
          note: "",
          elo: 1480,
          wins: 0,
          losses: 0,
          picks: 20,
          lastUsedAt: "2026-12-02T05:00:00Z",
          addedBy: "human",
          updatedAt: "2026-12-02T05:00:00Z",
        },
      },
    };

    const renamedSearch = buildKitRows({
      library: LIBRARY,
      kitState: richState,
      tab: "core",
      category: "all",
      query: "Zack Hero Whip",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(renamedSearch[0].id).toBe("whoosh-v2-core");
    expect(renamedSearch[0].title).toBe("Zack Hero Whip");
    expect(renamedSearch[0].displayName).toBe("Zack Hero Whip");
    expect(renamedSearch[0].originalTitle).toBe("Fast Air Whoosh 2");

    const originalSearch = buildKitRows({
      library: LIBRARY,
      kitState: richState,
      tab: "core",
      category: "all",
      query: "Fast Air Whoosh",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(originalSearch.map((r) => r.id)).toEqual(["whoosh-v2-core"]);

    const tagSearch = buildKitRows({
      library: LIBRARY,
      kitState: richState,
      tab: "core",
      category: "all",
      query: "zack-cut",
      tag: "",
      includeMc: false,
      narrationName: null,
    });
    expect(tagSearch.map((r) => r.id)).toEqual(["whoosh-v2-core"]);

    const baseOpts = {
      library: LIBRARY,
      kitState: richState,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: null,
    };
    expect(buildKitRows({ ...baseOpts, sortBy: "stars-desc" }).map((r) => r.id)).toEqual([
      "whoosh-v2-core",
      "bgm-tense-pulse",
      "pop-clean-click",
    ]);
    expect(buildKitRows({ ...baseOpts, sortBy: "stars-asc" }).map((r) => r.id)).toEqual([
      "pop-clean-click",
      "bgm-tense-pulse",
      "whoosh-v2-core",
    ]);
    expect(buildKitRows({ ...baseOpts, sortBy: "name-asc" }).map((r) => r.id)).toEqual([
      "bgm-tense-pulse",
      "pop-clean-click",
      "whoosh-v2-core",
    ]);
    expect(buildKitRows({ ...baseOpts, sortBy: "used" }).map((r) => r.id)).toEqual([
      "bgm-tense-pulse",
      "whoosh-v2-core",
      "pop-clean-click",
    ]);
    expect(buildKitRows({ ...baseOpts, sortBy: "elo" }).map((r) => r.id)).toEqual([
      "pop-clean-click",
      "whoosh-v2-core",
      "bgm-tense-pulse",
    ]);

    const coreRows = buildKitRows(baseOpts);
    const flatGroups = groupKitRows(coreRows, { mode: "none" });
    expect(flatGroups.length).toBe(1);
    expect(flatGroups[0].rows.length).toBe(3);

    const selectedVsOther = groupKitRows(coreRows, {
      mode: "selected-vs-other",
      selectedTags: ["transition"],
      selectedCategories: ["whoosh"],
    });
    expect(selectedVsOther.map((g) => [g.key, g.label, g.isOther ?? false, g.rows.map((r) => r.id)])).toEqual([
      ["__selected__", "Whoosh + Transition", false, ["whoosh-v2-core"]],
      ["__other__", "Other", true, ["bgm-tense-pulse", "pop-clean-click"]],
    ]);

    const byTag = groupKitRows(coreRows, { mode: "by-tag" });
    expect(byTag.map((g) => [g.label, g.isOther ?? false, g.rows.map((r) => r.id)])).toEqual([
      ["Badge", false, ["pop-clean-click"]],
      ["Zack Cut", false, ["whoosh-v2-core"]],
      ["Other", true, ["bgm-tense-pulse"]],
    ]);

    const byCat = groupKitRows(coreRows, { mode: "by-category" });
    expect(byCat.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ["BGM", ["bgm-tense-pulse"]],
      ["Whoosh", ["whoosh-v2-core"]],
      ["Pop & UI", ["pop-clean-click"]],
    ]);

    const strictView = richState.customViews[0];
    expect(countCustomViewRows(strictView, LIBRARY, richState)).toBe(1);

    const focusView = {
      ...strictView,
      id: "view-focus",
      minRating: 0,
      groupMode: "selected-vs-other",
    };
    expect(countCustomViewRows(focusView, LIBRARY, richState)).toBe(3);

    const availableTags = collectAvailableTags(richState, LIBRARY);
    expect(availableTags).toContain("zack-cut");
    expect(availableTags).toContain("badge");
    expect(availableTags).toContain("whoosh");
    expect(availableTags).toContain("animal");
    expect(availableTags).not.toContain("short");
    expect(availableTags).not.toContain("medium");
    expect(availableTags).not.toContain("long");
  });
});
