import { describe, expect, test } from "bun:test";

import {
  buildClipAlternativeOrder,
  buildKitRows,
  buildLibraryVoteRows,
  collectAvailableTags,
  computeCategoryCounts,
  countCustomViewRows,
  groupKitRows,
  inferLibraryKitCategory,
  isKitRowDragStartTarget,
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
    name: "pop-clean-click",
    title: "Clean Pop Click",
    kind: "sfx",
    category: "ui",
    source: "kenney",
    seconds: 0.14,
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
      tags: ["tight"],
      note: "",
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
      tags: [],
      note: "",
      elo: 1620,
      wins: 3,
      losses: 0,
      picks: 1,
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
    "pass-item": {
      id: "pass-item",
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
    "whoosh-banned-noise": {
      id: "whoosh-banned-noise",
      category: "whoosh",
      status: "ban",
      tier: 0,
      tags: [],
      note: "",
      elo: 1420,
      wins: 0,
      losses: 2,
      picks: 0,
      addedBy: "human",
      updatedAt: "2026-11-24T00:01:00Z",
    },
  },
};

describe("sound-kit-view invariants", () => {
  test("core tab orders Favorites before Elo, picks, and id, collapses family variants, and flags missing library items", () => {
    const core = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
      favoriteIds: new Set(["whoosh-v2-core"]),
    });
    expect(core.map((r) => r.id)).toEqual([
      "whoosh-v2-core",
      "pop-clean-click",
      "mc-tracked-core",
      "missing-old-hit",
    ]);
    expect(core[3].missingFromLibrary).toBe(true);
    expect(core[0].variantIds).toEqual(["whoosh-v2-core", "whoosh-v1-raw"]);
  });

  test("pass items sink below unreviewed inbox items and computeCategoryCounts tracks totals accurately", () => {
    const inbox = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "inbox",
      category: "impact",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
    });
    expect(inbox.map((r) => r.id)).toEqual(["inbox-newer", "inbox-older", "pass-item"]);
    const counts = computeCategoryCounts(LIBRARY, KIT_STATE, {
      scope: "curated",
      narrationName: "narration-guide",
    });
    expect(counts.totals.inbox).toBe(2);
    expect(counts.totals.pass).toBe(1);
    expect(counts.totals.core).toBe(4);
  });

  test("toggleAbSlot enforces 4-slot cap and rejects unsafe path-traversal ids", () => {
    expect(toggleAbSlot([], "s1")).toEqual(["s1"]);
    expect(toggleAbSlot(["s1", "s2"], "s1")).toEqual(["s2"]);
    expect(toggleAbSlot(["s1", "s2", "s3", "s4"], "s5")).toEqual(["s1", "s2", "s3", "s5"]);
    expect(toggleAbSlot(["s1"], "../evil")).toEqual(["s1"]);
  });

  test("inferLibraryKitCategory, buildLibraryVoteRows, drag target guard, and buildClipAlternativeOrder handle kit metadata", () => {
    expect(
      inferLibraryKitCategory(
        { name: "mc-cave", kind: "mc", category: "ambience", seconds: 8 },
        "mc",
      ),
    ).toBe("ambience");
    expect(
      inferLibraryKitCategory(
        { name: "mc-sword", kind: "mc", category: "combat", seconds: 0.4 },
        "mc",
      ),
    ).toBe("impact");
    expect(
      inferLibraryKitCategory(
        { name: "mc-beacon", kind: "mc", category: "magic", seconds: 1 },
        "mc",
      ),
    ).toBe("pop-ui");
    expect(
      inferLibraryKitCategory({ name: "mc-allay", kind: "mc", category: "mobs", seconds: 2 }, "mc"),
    ).toBe("foley-core");
    expect(
      inferLibraryKitCategory(
        { name: "bgm-1", kind: "bgm", category: "electronic", seconds: 90 },
        "bgm",
      ),
    ).toBe("bgm");

    const allay = {
      name: "mc-allay-1",
      title: "Allay 1",
      kind: "mc",
      category: "mobs",
      source: "minecraft",
      seconds: 2,
      family: "mc-allay",
      variant: 1,
    };
    const bat = {
      name: "mc-bat",
      title: "Bat",
      kind: "mc",
      category: "mobs",
      source: "minecraft",
      seconds: 1,
    };
    const voteRows = buildLibraryVoteRows({
      groups: [
        { key: "name:mc-bat", primary: bat, variants: [bat] },
        {
          key: "family:mc-allay",
          primary: allay,
          variants: [allay, { ...allay, name: "mc-allay-2", variant: 2 }],
        },
      ],
      kitState: {
        version: 1,
        abSlots: ["mc-bat"],
        decisions: [],
        items: {
          "mc-allay-1": {
            id: "mc-allay-1",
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
            updatedAt: "t",
          },
        },
      },
      kindOf: (x) => x.kind ?? "sfx",
      favoriteIds: new Set(["mc-allay-2"]),
    });
    expect(voteRows.map((r) => [r.id, r.abIndex, r.favoriteId])).toEqual([
      ["mc-bat", 0, "mc-bat"],
      ["mc-allay-1", -1, "mc-allay-2"],
    ]);

    const target = (m) => ({ closest: (sel) => (m.some((x) => sel.includes(x)) ? {} : null) });
    expect(isKitRowDragStartTarget(null)).toBe(false);
    expect(isKitRowDragStartTarget(target([]))).toBe(true);
    expect(isKitRowDragStartTarget(target(["button", "data-kit-row-focus"]))).toBe(true);
    expect(isKitRowDragStartTarget(target(["button"]))).toBe(false);
    expect(isKitRowDragStartTarget(target(["input"]))).toBe(false);

    const ten = Array.from({ length: 10 }, (_, i) => `whoosh-${i + 1}`);
    const init = buildClipAlternativeOrder(ten[0], ten);
    expect(init).toEqual(ten);
    const switched = buildClipAlternativeOrder(
      ten[4],
      ten.filter((id) => id !== ten[4]),
      init,
    );
    expect(switched).toEqual(ten);
    expect(buildClipAlternativeOrder(ten[4], ["whoosh-1", "whoosh-11"], switched)).toEqual([
      "whoosh-1",
      "whoosh-5",
      "whoosh-11",
    ]);
  });

  test("star rating order, displayName search, sortBy modes, groupKitRows, countCustomViewRows, and collectAvailableTags work together", () => {
    const richState = {
      version: 1,
      abSlots: [],
      decisions: [],
      customViews: [
        {
          id: "view-sig",
          name: "Sig",
          icon: "x",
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
          note: "",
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
          note: "zack",
          elo: 1700,
          wins: 5,
          losses: 0,
          picks: 3,
          lastUsedAt: "2026-12-01T01:00:00Z",
          addedBy: "human",
          updatedAt: "2026-12-01T01:00:00Z",
        },
      },
    };
    const base = {
      library: LIBRARY,
      kitState: richState,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: null,
      favoriteIds: new Set(["pop-clean-click"]),
    };
    expect(
      buildKitRows({ ...base, query: "Zack Hero Whip" }).map((r) => [
        r.id,
        r.title,
        r.originalTitle,
      ]),
    ).toEqual([["whoosh-v2-core", "Zack Hero Whip", "Fast Air Whoosh 2"]]);
    expect(buildKitRows({ ...base, sortBy: "stars-desc" }).map((r) => r.id)).toEqual([
      "whoosh-v2-core",
      "pop-clean-click",
    ]);
    expect(buildKitRows({ ...base, sortBy: "elo" }).map((r) => r.id)).toEqual([
      "pop-clean-click",
      "whoosh-v2-core",
    ]);
    const grouped = groupKitRows(buildKitRows(base), {
      mode: "selected-vs-other",
      selectedTags: ["transition"],
      selectedCategories: ["whoosh"],
    });
    expect(grouped.map((g) => [g.key, g.rows.map((r) => r.id)])).toEqual([
      ["__selected__", ["whoosh-v2-core"]],
      ["__other__", ["pop-clean-click"]],
    ]);
    expect(countCustomViewRows(richState.customViews[0], LIBRARY, richState)).toBe(1);
    const avail = collectAvailableTags(richState, LIBRARY);
    expect(avail).toContain("zack-cut");
    expect(avail).not.toContain("short");
  });
});
