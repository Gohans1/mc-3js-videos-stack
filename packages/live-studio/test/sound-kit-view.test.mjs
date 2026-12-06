import { describe, expect, test } from "bun:test";

import { buildKitRows, computeCategoryCounts, toggleAbSlot } from "../app/sound/sound-kit-view.ts";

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
      tier: 1,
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
  test("core tab enforces tier > elo > picks > id tie-breakers, collapses family variants, and flags missing library items", () => {
    const core = buildKitRows({
      library: LIBRARY,
      kitState: KIT_STATE,
      tab: "core",
      category: "all",
      query: "",
      tag: "",
      includeMc: false,
      narrationName: "narration-guide",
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
});
