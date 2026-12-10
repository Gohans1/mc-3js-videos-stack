import { expect, test } from "bun:test";

import {
  counted,
  lookOf,
  mixColor,
  phaseOf,
  scrambled,
  TEXT_IN,
  TEXT_OUT,
  typed,
} from "../src/titles";

test("phaseOf, typed, counted, scrambled, mixColor, and hold step semantics", () => {
  expect(phaseOf({ from: 2, to: 5 }, 1.99)).toBeNull();
  expect(phaseOf({ from: 2, to: 5 }, 2)).toEqual({ in: 1, out: 1 });
  expect(phaseOf({ from: 2, to: 5 }, 5)).toBeNull();
  expect(
    phaseOf({ from: 2, to: 5, in: { fx: "fade", len: 1 }, out: { fx: "fade", len: 0.5 } }, 4.75)!
      .out,
  ).toBeCloseTo(0.5, 9);
  expect(
    phaseOf({ from: 0, to: 1, in: { fx: "fade", len: 1.5 }, out: { fx: "fade", len: 0.5 } }, 0.875)!
      .out,
  ).toBeCloseTo(0.5, 9);

  expect(typed("Sealed room", 0)).toBe("");
  expect(typed("a😀b", 0.5)).toBe("a😀");
  expect(typed("ảb", 0.34)).toBe("ả");

  expect(counted("1,200 users and 40%", 0.5)).toBe("600 users and 20%");
  expect(counted("3.5x faster", 0)).toBe("0.0x faster");
  expect(counted("no digits here", 0.3)).toBe("no digits here");

  const sample = "SEALED 😀 42";
  expect(scrambled(sample, 1, 7)).toBe(sample);
  const mid = scrambled(sample, 0.35, 7);
  expect(mid).toBe(scrambled(sample, 0.35, 7));
  expect(mid.includes("\uD83D") && !mid.includes("😀")).toBe(false);
  expect(Array.from(mid)[6]).toBe(" ");

  expect(mixColor("#ff6b2c", "#ffffff", 0)).toBe("rgb(255, 107, 44)");
  expect(mixColor("RebeccaPurple", "white", 0)).toBe("rgb(102, 51, 153)");
  expect(mixColor("not-a-color", "#ffffff", Number.NaN)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);

  const holdAt = (p: number, hold?: number) =>
    lookOf({ kind: "text", in: { fx: "fade", len: 0.5, hold } }, { in: p, out: 1 }).alpha;
  expect(holdAt(0.1, 2)).toBe(holdAt(0, 2));
  expect(holdAt(0.2, 2)).toBeCloseTo(holdAt(2 / 15), 6);
  expect(holdAt(0.2)).toBeGreaterThan(holdAt(0.2, 2));
});

test("lookOf voices settle at p=1, respect stagger flags, compose dual slots, and run custom voices", () => {
  for (const v of TEXT_IN) {
    const settled = lookOf({ kind: "text", in: { fx: v.id, len: v.len } }, { in: 1, out: 1 });
    expect(settled).toMatchObject({
      alpha: 1,
      dx: 0,
      dy: 0,
      rot: 0,
      scaleX: 1,
      scaleY: 1,
      blur: 0,
      show: 1,
      echo: 0,
    });
  }
  for (const [side, voices] of [
    ["in", TEXT_IN],
    ["out", TEXT_OUT],
  ] as const) {
    for (const v of voices) {
      const look = (stagger: number) =>
        lookOf({ kind: "text", [side]: { fx: v.id, len: 1, stagger } }, { in: 0.5, out: 0.5 });
      expect(Boolean(v.stagger), v.id).toBe(
        JSON.stringify(look(0.1)) !== JSON.stringify(look(0.9)),
      );
    }
  }
  const both = lookOf(
    {
      kind: "text",
      from: 0,
      to: 3,
      text: "A\nB",
      in: { fx: "wordRise", len: 0.6 },
      out: { fx: "clipDrop", len: 0.4 },
    },
    { in: 0.4, out: 0.4 },
  );
  expect(both.wordMode).toBe("wordRise");
  expect(both.clip).toEqual({ kind: "line" });
  expect(
    lookOf({ kind: "text", in: { fx: "hueSweepIn", len: 0.5 } }, { in: 1, out: 1 }).sweepAt,
  ).toBe(-1);

  const custom = lookOf(
    { kind: "text", in: { fx: "orbitTilt" } },
    { in: 0.5, out: 1 },
    {
      text: {
        in: [
          {
            id: "orbitTilt",
            title: "Orbit",
            len: 0.5,
            cat: "Clean",
            step: (st, p) => {
              st.rot += (1 - p) * 24;
            },
          },
        ],
      },
    },
  );
  expect(custom.rot).toBeCloseTo(12, 5);
});
