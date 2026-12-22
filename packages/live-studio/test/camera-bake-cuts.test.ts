import { afterAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";

import { bakeCamera, type Vec3 } from "../src/camera-bake";
import { editInStudio, film, LOOK, move, read } from "./helpers/bake-film";

const quiet = spyOn(console, "log").mockImplementation(() => {});
afterAll(() => quiet.mockRestore());

const studioCapture = (before: any, key: { id: string; t: number; p: Vec3 } & Record<string, unknown>) => {
  const { id: _, cut: __, tailId: ___, ...fields } = before;
  return { ...fields, l: LOOK, motion: "linear", ease: "linear", ...key };
};
const at = (rows: any[], t: number) => rows.find((row) => Math.abs(row.t - t) < 1e-3);
const NEW: Vec3 = [0, 5, 10];

const loneCut = (rows: any[]) => [
  studioCapture(at(rows, 2), { id: "split-cut", t: 2, p: NEW, cut: true, tailId: false }),
];
const tailAndCut = (rows: any[]) => {
  const before = at(rows, 59 / 30);
  return [
    studioCapture(before, { id: "split-tail", t: 1.999, p: at(rows, 2).p }),
    studioCapture(before, { id: "split-cut", t: 2, p: NEW, cut: true, tailId: "split-tail" }),
  ];
};

test.each([
  ["one cut key on a baked row's second", loneCut],
  ["a tail and its cut key", tailAndCut],
])("a Studio split (%s) is not bent around, and the bake warns of its one frame", (_, split) => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const script = read(dir);
    editInStudio(dir, (rows) => [...rows, ...split(rows)].toSorted((a, b) => a.t - b.t));

    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");

    const baked = read(dir).filter((row) => row.id.startsWith("cam-"));
    expect(baked.map((row) => row.p)).toEqual(
      baked.map((row) => script.find((was) => was.id === row.id).p),
    );
    expect(report).toMatch(/WARNING[^\n]*one frame[^\n]*split-cut at 2 s/);
    expect(report).not.toContain("bent the baked move");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an ordinary key beside a Studio cut bends only its own side of it", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    editInStudio(dir, (rows) => {
      const moved = (id: string, t: number, up: number) => {
        const near = at(rows, t);
        return studioCapture(near, { id, t: t + 0.01, p: [near.p[0], near.p[1] + up, near.p[2]] });
      };
      return [...rows, ...loneCut(rows), moved("low", 1.6, -1), moved("high", 2.4, 2)]
        .toSorted((a, b) => a.t - b.t);
    });

    bakeCamera({ cam: move() }, { film: dir });

    const rows = read(dir).filter((row) => row.id.startsWith("cam-"));
    expect(rows.filter((row) => row.t < 2).every((row) => row.p[1] <= 2)).toBe(true);
    expect(rows.filter((row) => row.t > 2).every((row) => row.p[1] >= 2)).toBe(true);
    expect([at(rows, 59 / 30).p[1] < 2, at(rows, 61 / 30).p[1] > 2]).toEqual([true, true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
