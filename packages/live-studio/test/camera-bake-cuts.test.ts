import { afterAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";

import { bakeCamera, stops, type Vec3 } from "../src/camera-bake";
import { cameraMotionReport } from "../src/camera-motion.mjs";
import { A, B, editInStudio, film, filmCli, LOOK, move, read } from "./helpers/bake-film";

const quiet = spyOn(console, "log").mockImplementation(() => {});
afterAll(() => quiet.mockRestore());

const studioCapture = (before: any, key: { id: string; t: number; p: Vec3 } & Record<string, unknown>) => {
  const { id: _, cut: __, tailId: ___, ...fields } = before;
  return { ...fields, l: LOOK, motion: "linear", ease: "linear", ...key };
};
const at = (rows: any[], t: number) => rows.find((row) => Math.abs(row.t - t) < 1e-3);
const NEW: Vec3 = [0, 5, 10];
const newAngleAt2 = () => ({
  a: stops([
    [0, A, LOOK, 40],
    [1, A, LOOK, 40],
    [2, B, LOOK, 30],
  ]),
  b: stops(
    [
      [2, NEW, LOOK, 30],
      [3, NEW, LOOK, 30],
    ],
    { cut: true },
  ),
});
const studioRows = (rows: any[]) => rows.filter((row) => !/^(a|b|cam)-/.test(row.id)).map((row) => row.id);
const add = (dir: string, rows: (now: any[]) => any[]) =>
  editInStudio(dir, (now) => [...now, ...rows(now)].toSorted((a, b) => a.t - b.t));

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

const atTheCut = {
  "a plain key": (rows: any[]) => [studioCapture(at(rows, 2), { id: "mine", t: 2, p: NEW })],
  "a lone cut": loneCut,
  "a tail before the clash window and its cut": (rows: any[]) => [
    studioCapture(at(rows, 59 / 30), { id: "split-tail", t: 1.998, p: at(rows, 2).p }),
    studioCapture(at(rows, 59 / 30), { id: "split-cut", t: 2, p: NEW, cut: true, tailId: "split-tail" }),
  ],
};

test.each(Object.entries(atTheCut))("at a script cut the script wins over %s, for good", (_, studio) => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const mine = studio(read(dir)).map((row) => row.id);
    add(dir, studio);
    bakeCamera({ cam: move() }, { film: dir });

    const first = bakeCamera(newAngleAt2(), { film: dir }).join("\n");
    const second = bakeCamera(newAngleAt2(), { film: dir }).join("\n");

    const rows = read(dir);
    expect(rows.filter((row) => row.cut).map((row) => [row.id, row.t])).toEqual([["b-0", 2]]);
    expect(studioRows(rows)).toEqual([]);
    for (const id of mine) expect(first).toMatch(new RegExp(`DROPPED[^\\n]*${id}`));
    expect(second).not.toMatch(/WARNING|POP/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the delete commands the split warning names clear it", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    add(dir, tailAndCut);
    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");

    const ids = [...report.matchAll(/film cam delete --id ([\w-]+)/g)].map((found) => found[1]!);
    for (const id of ids) expect(filmCli(dir, "cam", "delete", "--id", id)).toBe(0);
    const after = bakeCamera({ cam: move() }, { film: dir }).join("\n");

    expect(ids).toEqual(["split-cut", "split-tail"]);
    expect(after).not.toContain("WARNING");
    expect(studioRows(read(dir))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a Studio cut whose angle holds, in a gap or on the last baked second, is not warned", () => {
  const dir = film();
  try {
    const tracks = {
      cam: move(),
      next: stops([
        [5, B, LOOK, 30],
        [6, B, LOOK, 30],
      ]),
    };
    bakeCamera(tracks, { film: dir });
    add(dir, (rows) => [
      studioCapture(at(rows, 3), { id: "in-gap", t: 4, p: NEW, cut: true, tailId: false }),
      studioCapture(at(rows, 6), { id: "at-end", t: 6, p: NEW, cut: true, tailId: false }),
    ]);

    const report = bakeCamera(tracks, { film: dir }).join("\n");

    expect(report).not.toContain("one frame");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a muted key neither bends the move, takes a baked row's place nor hides a span", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const script = read(dir);
    add(dir, (rows) => [
      studioCapture(at(rows, 2), { id: "off", t: 2.01, p: NEW, muted: true }),
      studioCapture(at(rows, 2.5), { id: "on", t: 2.5, p: { target: "Barrel", offset: [0, 0, 1] }, muted: true }),
    ]);

    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");

    const rows = read(dir);
    expect(studioRows(rows)).toEqual(["off", "on"]);
    expect(rows.filter((row) => row.id.startsWith("cam-")).map((row) => row.p)).toEqual(script.map((row) => row.p));
    expect(report).not.toMatch(/bent the baked move|WARNING/);
    expect(cameraMotionReport(rows, { pkg: {} }).join("\n")).not.toContain("anchored");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Studio cut on the last second before a gap is warned as a glide, not as one frame", () => {
  const dir = film();
  try {
    const tracks = {
      cam: move(),
      next: stops([
        [5, B, LOOK, 30],
        [6, B, LOOK, 30],
      ]),
    };
    bakeCamera(tracks, { film: dir });
    add(dir, (rows) => [
      studioCapture(at(rows, 3), { id: "before-gap", t: 3, p: NEW, cut: true, tailId: false }),
    ]);

    const report = bakeCamera(tracks, { film: dir }).join("\n");

    expect(report).toMatch(/WARNING[^\n]*before-gap at 3 s/);
    expect(report).not.toContain("one frame");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
