import { describe, expect, test } from "bun:test";

import {
  ALL_FORTNITE_DANCE_IDS,
  FORTNITE_DANCE_CATALOG_INFO,
  FORTNITE_DANCE_CREDITS,
  FORTNITE_DANCE_IDS,
  FORTNITE_DANCES,
  fortniteDanceCues,
  fortniteDanceSequence,
  getFortniteDance,
  HAND_POSES,
  listFortniteDances,
  resolveFortniteDanceId,
} from "../../src/fortnite-dances";
import { perform } from "../../src/perform";
import { describeFortniteDance, loadCastFixture } from "./_harness";

describe("real-actor/fortnite-dances registry", () => {
  test("exports rich catalog metadata, alias resolution, filtering, and throws clearly on unknown id", () => {
    expect(ALL_FORTNITE_DANCE_IDS.length).toBe(16);
    expect(Object.keys(FORTNITE_DANCE_CATALOG_INFO).length).toBe(16);
    expect(FORTNITE_DANCE_IDS).toContain("default");
    expect(FORTNITE_DANCES.default?.id).toBe("default");
    expect(FORTNITE_DANCE_CREDITS.default?.license).toContain("CC");
    expect(listFortniteDances().length).toBe(FORTNITE_DANCE_IDS.length);

    expect(resolveFortniteDanceId("default")).toBe("default");
    expect(resolveFortniteDanceId("Dance Moves")).toBe("default");
    expect(resolveFortniteDanceId("default_dance")).toBe("default");
    expect(getFortniteDance("Turk Dance").id).toBe("default");

    const tierS = listFortniteDances({ tier: "S" });
    expect(tierS.some((m) => m.id === "default")).toBe(true);
    expect(listFortniteDances({ tag: "classic" }).some((m) => m.id === "default")).toBe(true);
    expect(listFortniteDances({ query: "finger-gun" }).some((m) => m.id === "default")).toBe(true);
    expect(listFortniteDances({ query: "zzz-no-match-zzz" })).toEqual([]);

    expect(HAND_POSES.L_SIGN.index).toBe(0);
    expect(HAND_POSES.GOGGLES.index).toBeGreaterThan(0.5);
    expect(() => getFortniteDance("nonexistent-dance")).toThrow(/Registered dances/);
  });

  test("fortniteDanceCues and fortniteDanceSequence chain dances cleanly into perform()", async () => {
    const cuesRes = fortniteDanceCues(
      [
        { dance: "Dance Moves", duration: 2.0 },
        { dance: "default", duration: 1.5, rate: 1.2 },
      ],
      { startAt: 1.0, at: [0, 0], yaw: 0.25 },
    );
    expect(cuesRes.cues.length).toBe(2);
    expect(cuesRes.cues[0]!.t).toBeCloseTo(1.0, 5);
    expect(cuesRes.cues[1]!.t).toBeCloseTo(3.0, 5);
    expect(cuesRes.totalDuration).toBeCloseTo(3.5, 5);

    const person = await loadCastFixture("Male_Adult_08.glb");
    const seq = fortniteDanceSequence(
      person,
      [
        { dance: "Default Dance", duration: 2.0 },
        { dance: "Dance Moves", duration: 2.0, rate: 1.1, from: 1.0 },
      ],
      { startAt: 0, at: [0, 0], yaw: 0 },
    );
    const show = perform(person, seq.acts, seq.cues);
    expect(show.warnings).toEqual([]);
    show.at(0.5);
    show.at(2.5);
    const f1 = seq.face(0.5);
    const f2 = seq.face(2.5);
    expect(Object.keys(f1).length).toBeGreaterThan(4);
    expect(Object.keys(f2).length).toBeGreaterThan(4);
  });
});

describeFortniteDance("default", {
  minTorsoDist: 0.14,
  minKneeDist: 0.185,
  minShinDist: 0.105,
  maxHeadPitchUpDeg: 20,
  clapTimes: [0.38, 2.42],
  crossedArmsAfter: 5.75,
  expectAntiClipDelta: true,
  expectClavicleDelta: true,
  expectGroundDelta: true,
});
