import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  ALL,
  categoryHeading,
  filterAndSortLibrary,
  groupLibraryFamilies,
  indexTimelineSounds,
  searchPlaceholder,
  shuffleLibraryGroups,
  timelineLibraryView,
  warmSearchTokens,
} from "../app/sound/library-view.ts";

const SAMPLE = [
  {
    name: "ear-click-double",
    seconds: 0.08,
    title: "Click · double",
    kind: "sfx",
    category: "clicks",
    source: "earshot",
    origin: "synth",
  },
  {
    name: "mixkit-168",
    seconds: 1.2,
    title: "Fast air sweep",
    kind: "sfx",
    category: "transitions",
    source: "mixkit",
  },
  { name: "paper_grab", seconds: 1.8, kind: "sfx", category: "foley", source: "film" },
  {
    name: "bgm-night-owl",
    seconds: 189,
    title: "Night Owl",
    artist: "Broke For Free",
    kind: "bgm",
    category: "electronic",
    source: "free-music-archive",
  },
];

describe("sound-library-view invariants", () => {
  test("indexTimelineSounds resolves chosen clip picks and excludes narration from SFX/BGM", () => {
    const lanes = {
      beds: [{ name: "music", from: 0, to: 3 }],
      sfx: [
        { name: "original", at: 0, try: ["alternate"] },
        { name: "disabled", at: 2 },
        { name: "narration", at: 3 },
      ],
      narration: "narration",
    };
    const picks = new Map([
      ["original", "alternate"],
      ["disabled", null],
    ]);
    const used = indexTimelineSounds(lanes, (clip) =>
      picks.has(clip.name) ? picks.get(clip.name) : clip.name,
    );
    assert.deepEqual([...used.keys()], ["music", "alternate"]);

    const items = ["music", "alternate", "original", "narration"].map((name) => ({
      name,
      seconds: 1,
    }));
    const catalog = filterAndSortLibrary({
      items,
      favs: [],
      nav: { group: "yours", leaf: "timeline" },
      source: "mixkit",
      origin: "synth",
      query: "alt",
      kindOf: (item) => used.get(item.name)?.kind ?? "sfx",
      narrationName: lanes.narration,
    });
    const result = timelineLibraryView(
      catalog.tree,
      items.filter((item) => used.has(item.name)),
      "alt",
      true,
    );
    assert.deepEqual(
      result.shown.map((item) => item.name),
      ["alternate"],
    );
    const musicOnly = timelineLibraryView(
      catalog.tree,
      items.filter((item) => used.has(item.name)),
      "alt",
      true,
      ["music"],
    );
    assert.deepEqual(musicOnly.shown, []);
    assert.equal(musicOnly.tree[0].leaves.find((leaf) => leaf.id === "timeline").count, 0);
    assert.equal(catalog.activeSource, ALL);
    assert.equal(catalog.activeOrigin, ALL);
  });

  test("excludes narration stem and enforces strict origin filtering without silent fallback", () => {
    const withNarration = [...SAMPLE, { name: "narration", seconds: 107.52 }];
    const sfxView = filterAndSortLibrary({
      items: withNarration,
      favs: [],
      nav: { group: "sfx", leaf: "all" },
      source: "all",
      query: "",
      kindOf: (x) => (x.name === "narration" ? "sfx" : (x.kind ?? "sfx")),
      narrationName: "narration",
      voiceCount: 4,
    });
    assert.ok(!sfxView.shown.some((x) => x.name === "narration"));

    const synthOnly = filterAndSortLibrary({
      items: SAMPLE,
      favs: [],
      nav: { group: "sfx", leaf: "all" },
      origin: "synth",
      source: "all",
      query: "",
      kindOf: (x) => x.kind ?? "sfx",
    });
    assert.deepEqual(
      synthOnly.shown.map((x) => x.name),
      ["ear-click-double"],
    );
    assert.equal(synthOnly.activeOrigin, "synth");
  });

  test("warmSearchTokens warms slices incrementally without dropping search matches", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      name: `sfx-slice-${i}`,
      seconds: 0.5,
      title: `Slice Sound ${i}`,
      kind: "sfx",
      category: "foley",
      source: "mixkit",
    }));
    assert.equal(warmSearchTokens(items, 0, 2), 2);
    assert.equal(warmSearchTokens(items, 2, 2), 4);
    assert.equal(warmSearchTokens(items, 4, 2), 5);
    const res = filterAndSortLibrary({
      items,
      favs: [],
      nav: { group: "sfx", leaf: "all" },
      source: "all",
      query: "slice sound 3",
      kindOf: (x) => x.kind ?? "sfx",
    });
    assert.deepEqual(
      res.shown.map((x) => x.name),
      ["sfx-slice-3"],
    );
  });

  test("combined filters count families accurately, shuffleLibraryGroups is deterministic, and Yours > Core Kit filters cleanly", () => {
    const items = [
      { name: "paper-1", title: "Paper 1", category: "foley", family: "paper", source: "mixkit" },
      { name: "paper-2", title: "Paper 2", category: "foley", family: "paper", source: "mixkit" },
      {
        name: "paper-click",
        title: "Paper click",
        category: "clicks",
        source: "mixkit",
        origin: "synth",
      },
      {
        name: "paper-bgm",
        title: "Paper beat",
        kind: "bgm",
        category: "electronic",
        source: "mixkit",
      },
    ].map((x) => ({ ...x, seconds: 1 }));
    const view = filterAndSortLibrary({
      items,
      favs: [],
      kindOf: (x) => x.kind ?? "sfx",
      nav: { group: "sfx", leaf: "all" },
      origin: "real",
      source: "mixkit",
      query: "paper",
    });
    assert.equal(groupLibraryFamilies(view.shown).length, 1);
    assert.equal(view.tree.find((s) => s.id === "bgm").count, 1);
    assert.equal(view.tree.find((s) => s.id === "sfx").count, 1);

    const groups = Array.from({ length: 16 }, (_, i) => ({
      key: `family:s-${i}`,
      primary: { name: `s-${i}` },
      variants: [{ name: `s-${i}` }],
    }));
    const sA = shuffleLibraryGroups(groups, 101);
    assert.deepEqual(
      sA.map((g) => g.key),
      shuffleLibraryGroups(groups, 101).map((g) => g.key),
    );
    assert.notDeepEqual(
      sA.map((g) => g.key),
      groups.map((g) => g.key),
    );
    assert.notDeepEqual(
      sA.map((g) => g.key),
      shuffleLibraryGroups(groups, 202).map((g) => g.key),
    );
    assert.deepEqual(
      shuffleLibraryGroups(
        groups.filter((g) => g.key !== sA[0].key),
        101,
      ).map((g) => g.key),
      sA.slice(1).map((g) => g.key),
    );

    const kitView = filterAndSortLibrary({
      items: SAMPLE,
      favs: ["mixkit-168"],
      coreKitIds: ["mixkit-168", "bgm-night-owl", "missing-id"],
      nav: { group: "yours", leaf: "kit" },
      source: ALL,
      query: "",
      kindOf: (x) => x.kind ?? "sfx",
    });
    assert.equal(
      kitView.tree.find((s) => s.id === "yours").leaves.find((l) => l.id === "kit").count,
      2,
    );
    assert.deepEqual(
      kitView.shown.map((x) => x.name),
      ["mixkit-168", "bgm-night-owl"],
    );
    assert.equal(categoryHeading({ group: "yours", leaf: "kit" }), "Core Kit");
    assert.equal(searchPlaceholder({ group: "yours", leaf: "kit" }), "Search Core Kit");
  });
});
