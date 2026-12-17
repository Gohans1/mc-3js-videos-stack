import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  FORTNITE_DANCE_DURATION,
  fortniteDefaultDanceClip,
  fortniteDefaultDanceFace,
} from "../../src/fortnite-dance";
import {
  ALL_FORTNITE_DANCE_IDS,
  FORTNITE_DANCE_CATALOG_INFO,
  FORTNITE_DANCE_CREDITS,
  FORTNITE_DANCE_IDS,
  FORTNITE_DANCES,
  fortniteDanceAct,
  fortniteDanceCues,
  fortniteDanceFace,
  fortniteDanceSequence,
  getFortniteDance,
  listFortniteDances,
  resolveFortniteDanceId,
} from "../../src/fortnite-dances";
import { perform } from "../../src/perform";
import { CAST_FIXTURES, loadCastFixture } from "./_harness";

describe("real-actor/fortnite-dances catalog", () => {
  test("registers all 16 approved Fortnite dances with valid metadata and credits", () => {
    expect(FORTNITE_DANCE_IDS.length).toBe(16);
    expect([...FORTNITE_DANCE_IDS].sort()).toEqual([...ALL_FORTNITE_DANCE_IDS].sort());

    const listed = listFortniteDances();
    expect(listed.length).toBe(16);

    let musicalCount = 0;
    for (const meta of listed) {
      const def = FORTNITE_DANCES[meta.id];
      expect(def, `${meta.id} definition`).toBeDefined();
      expect(def.id).toBe(meta.id);
      expect(FORTNITE_DANCE_CATALOG_INFO[meta.id]).toBeDefined();
      expect(FORTNITE_DANCE_CREDITS[meta.id]).toEqual(def.credit);

      expect(meta.title.length, `${meta.id} title`).toBeGreaterThan(0);
      expect(meta.aliases.length, `${meta.id} aliases`).toBeGreaterThan(0);
      expect(meta.mood.length, `${meta.id} mood`).toBeGreaterThan(0);
      expect(meta.tags.length, `${meta.id} tags`).toBeGreaterThan(0);
      expect(meta.signatureMoves.length, `${meta.id} signatureMoves`).toBeGreaterThan(0);
      expect(meta.duration, `${meta.id} duration`).toBeGreaterThan(0);
      expect(meta.duration).toBe(def.data.duration);
      expect(meta.fps, `${meta.id} fps`).toBeGreaterThan(0);
      expect(meta.frames, `${meta.id} frames`).toBeGreaterThanOrEqual(2);
      if (meta.bpm !== undefined) {
        expect(meta.bpm, `${meta.id} bpm`).toBeGreaterThan(0);
        musicalCount++;
      }

      expect(meta.credit.title.length, `${meta.id} credit.title`).toBeGreaterThan(0);
      expect(meta.credit.source.length, `${meta.id} credit.source`).toBeGreaterThan(0);
      expect(meta.credit.author.length, `${meta.id} credit.author`).toBeGreaterThan(0);
      expect(meta.credit.url.length, `${meta.id} credit.url`).toBeGreaterThan(0);
      expect(meta.credit.license.length, `${meta.id} credit.license`).toBeGreaterThan(0);
    }

    expect(musicalCount).toBe(15);
  });

  test("resolves slugs, full titles, case variants, and popular aliases cleanly", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["default", "default"],
      ["Default Dance", "default"],
      ["Dance Moves", "default"],
      ["Turk Dance", "default"],
      ["The Floss", "floss"],
      ["Backpack Kid", "floss"],
      ["Take the L", "take-the-l"],
      ["loser", "take-the-l"],
      ["Orange Justice", "orange-justice"],
      ["Orange Shirt Kid", "orange-justice"],
      ["Griddy", "get-griddy"],
      ["Right Foot Creep", "get-griddy"],
      ["Billy", "billy-bounce"],
      ["IKONIK", "scenario"],
      ["Love Scenario", "scenario"],
      ["Shuffle", "electro-shuffle"],
      ["Carlton", "fresh"],
      ["Carlton Dance", "fresh"],
      ["Take On Me", "best-mates"],
      ["Disco Funk", "boogie-down"],
      ["Shoot", "hype"],
      ["BlocBoy", "hype"],
      ["Donkey Laugh", "laugh-it-up"],
      ["LOL", "laugh-it-up"],
      ["The Renegade", "renegade"],
      ["Lottery", "renegade"],
      ["Horse Dance", "gangnam-style"],
      ["PSY", "gangnam-style"],
      ["Smooth Moves", "smooth-moves"],
      ["Kpop 03", "smooth-moves"],
    ];

    for (const [query, expectedId] of cases) {
      expect(resolveFortniteDanceId(query), `resolve "${query}"`).toBe(expectedId);
      expect(getFortniteDance(query).id, `get "${query}"`).toBe(expectedId);
    }

    expect(resolveFortniteDanceId("not-a-real-dance")).toBeNull();
    expect(resolveFortniteDanceId("   ")).toBeNull();
    expect(() => getFortniteDance("not-a-real-dance")).toThrow(/Unknown or unregistered/);
  });

  test("filters catalog accurately by tier, mood, tag, and free-text query", () => {
    const tierS = listFortniteDances({ tier: "S" });
    const tierA = listFortniteDances({ tier: "A" });
    const tierB = listFortniteDances({ tier: "B" });
    expect(tierS.length).toBe(5);
    expect(tierA.length).toBe(8);
    expect(tierB.length).toBe(3);

    const kpop = listFortniteDances({ tag: "kpop" }).map((d) => d.id);
    expect(kpop).toEqual(["scenario", "gangnam-style", "smooth-moves"]);

    const taunting = listFortniteDances({ mood: "taunting" }).map((d) => d.id);
    expect(taunting).toEqual(["take-the-l"]);

    const joyful = listFortniteDances({ mood: "JOYFUL" }).map((d) => d.id);
    expect(joyful).toEqual(["billy-bounce", "fresh"]);

    const goggles = listFortniteDances({ query: "goggles" }).map((d) => d.id);
    expect(goggles).toEqual(["get-griddy"]);

    const combined = listFortniteDances({ tier: "S", tag: "viral" }).map((d) => d.id);
    expect(combined).toEqual(["floss", "orange-justice"]);

    const combinedMoodTag = listFortniteDances({ tier: "A", mood: "joyful", tag: "retro" }).map(
      (d) => d.id,
    );
    expect(combinedMoodTag).toEqual(["fresh"]);
  });

  test("chains multiple dances smoothly via fortniteDanceSequence on a real cast rig", async () => {
    const person = await loadCastFixture(CAST_FIXTURES[0]!.file);

    const seq = fortniteDanceSequence(
      person,
      [
        { dance: "Griddy", duration: 2.0 },
        { dance: "Take the L", duration: 1.6 },
        { dance: "Carlton", duration: 2.2 },
        { dance: "Default Dance", from: 0, to: 2.0 },
      ],
      { startAt: 0.5, at: [0, 0], yaw: 0 },
    );

    expect(seq.cues.length).toBe(4);
    expect(seq.schedule.length).toBe(4);
    expect(seq.totalDuration).toBeCloseTo(7.8, 3);
    expect(seq.schedule.map((s) => s.id)).toEqual([
      "get-griddy",
      "take-the-l",
      "fresh",
      "default",
    ]);

    const cuesOnly = fortniteDanceCues(
      [
        { dance: "Griddy", duration: 2.0 },
        { dance: "Take the L", duration: 1.6 },
      ],
      { startAt: 0.5 },
    );
    expect(cuesOnly.totalDuration).toBeCloseTo(3.6, 3);
    expect(cuesOnly.cues.length).toBe(2);

    const show = perform(person, seq.acts, seq.cues);
    expect(show.warnings).toEqual([]);

    for (let i = 0; i <= 40; i++) {
      const t = 0.5 + (i / 40) * seq.totalDuration;
      show.at(t);
      person.updateMatrixWorld(true);
      const hips = person.getObjectByName("mixamorigHips")!.getWorldPosition(new THREE.Vector3());
      expect(Number.isFinite(hips.x) && Number.isFinite(hips.y) && Number.isFinite(hips.z)).toBe(
        true,
      );
      const face = seq.face(t);
      const values = Object.values(face);
      expect(values.length).toBeGreaterThan(0);
      for (const v of values) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }

    const singleAct = fortniteDanceAct(person, "IKONIK");
    expect(singleAct.motion.duration).toBeCloseTo(FORTNITE_DANCES.scenario.data.duration, 3);

    const compatClip = fortniteDefaultDanceClip(person);
    expect(compatClip.duration).toBeCloseTo(FORTNITE_DANCE_DURATION, 3);
    expect(fortniteDefaultDanceFace(1.2)).toEqual(fortniteDanceFace("default", 1.2));
  }, { timeout: 15000 });
});
