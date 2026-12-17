import { describe, expect, test } from "bun:test";

import {
  ACTING_BEATS,
  ACTING_BEAT_CLIPS,
  ACTING_BEAT_IDS,
  FEET_ON_DESK_PHONE_CALL_PRESETS,
  POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS,
  WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS,
  buriedFace,
  createCrossedArmsHeadShake,
  createCryingToAngryDeskSlam,
  createFeetOnDeskPhoneCall,
  getActingBeat,
  listActingBeats,
  parabolicHop,
  resolveActingBeatId,
} from "real-actor/beats";

describe("real-actor/beats registry and barrel exports", () => {
  test("exports all 3 acting beat IDs, metadata, clip refs, and barrel factories", () => {
    expect(ACTING_BEAT_IDS).toEqual([
      "feet-on-desk-phone-call",
      "police-crossed-arms-head-shake",
      "woman-crying-to-angry-desk-slam",
    ]);
    expect(Object.keys(ACTING_BEATS)).toEqual([...ACTING_BEAT_IDS]);
    expect(ACTING_BEAT_CLIPS["feet-on-desk-phone-call"]).toHaveLength(2);
    expect(ACTING_BEAT_CLIPS["police-crossed-arms-head-shake"]).toHaveLength(2);
    expect(ACTING_BEAT_CLIPS["woman-crying-to-angry-desk-slam"]).toHaveLength(2);

    expect(typeof createFeetOnDeskPhoneCall).toBe("function");
    expect(typeof createCrossedArmsHeadShake).toBe("function");
    expect(typeof createCryingToAngryDeskSlam).toBe("function");
    expect(typeof buriedFace).toBe("function");
    expect(typeof parabolicHop).toBe("function");
    expect(FEET_ON_DESK_PHONE_CALL_PRESETS.cast).toBe("Business_Male_02");
    expect(POLICE_CROSSED_ARMS_HEAD_SHAKE_PRESETS.cast).toBe("Police_Male_03");
    expect(WOMAN_CRYING_TO_ANGRY_DESK_SLAM_PRESETS.cast).toBe("Female_Adult_14");
  });

  test.each([
    ["feet-on-desk-phone-call", "feet-on-desk-phone-call"],
    ["feet on desk", "feet-on-desk-phone-call"],
    ["boss phone call", "feet-on-desk-phone-call"],
    ["police_crossed_arms_head_shake", "police-crossed-arms-head-shake"],
    ["crossed arms", "police-crossed-arms-head-shake"],
    ["woman crying to angry desk slam", "woman-crying-to-angry-desk-slam"],
    ["desk slam", "woman-crying-to-angry-desk-slam"],
    ["crying", "woman-crying-to-angry-desk-slam"],
    ["nonexistent-acting-beat", null],
    ["   ", null],
  ] as const)("resolveActingBeatId(%p) -> %p", (query, expected) => {
    expect(resolveActingBeatId(query)).toBe(expected);
  });

  test("getActingBeat returns matching metadata and throws cleanly on unknown queries", () => {
    const meta = getActingBeat("desk slam");
    expect(meta.id).toBe("woman-crying-to-angry-desk-slam");
    expect(meta.defaultCast).toBe("Female_Adult_14");
    expect(() => getActingBeat("moonwalk")).toThrow(/Unknown acting beat "moonwalk"/);
  });

  test("listActingBeats filters cleanly by category, mood, tag, and free-text query", () => {
    expect(listActingBeats()).toHaveLength(3);
    expect(listActingBeats({ category: "office-power" }).map((m) => m.id)).toEqual([
      "feet-on-desk-phone-call",
    ]);
    expect(listActingBeats({ mood: "stern" }).map((m) => m.id)).toEqual([
      "police-crossed-arms-head-shake",
    ]);
    expect(listActingBeats({ tag: "desk-slam" }).map((m) => m.id)).toEqual([
      "woman-crying-to-angry-desk-slam",
    ]);
    expect(listActingBeats({ query: "executive-office" }).map((m) => m.id)).toEqual([
      "feet-on-desk-phone-call",
    ]);
    expect(listActingBeats({ query: "mixamo:c9c90fbc" }).map((m) => m.id)).toEqual([
      "police-crossed-arms-head-shake",
    ]);
  });
});
