import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { cameraAt } from "film-stage/camera";

import { bakeCamera, flight, stops, type Vec3 } from "../src/camera-bake";
import { cameraMotionReport } from "../src/camera-motion.mjs";
import { CamTimeline, problems } from "../src/contract";
import { openTimelineFile } from "../src/timeline_file.mjs";
import { A, B, CAM, editInStudio, film, LOOK, move, moveKey, read } from "./helpers/bake-film";

const byId = (rows: any[], id: string) => rows.find((row) => row.id === id);
const printed = spyOn(console, "log").mockImplementation(() => {});
afterAll(() => printed.mockRestore());

test("stops bake a still hold, an eased move and rows the studio accepts", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const rows = read(dir);
    expect(problems(CamTimeline, rows, CAM)).toEqual([]);
    expect(rows).toHaveLength(91);
    expect([byId(rows, "cam-0").p, byId(rows, "cam-30").p]).toEqual([A, A]);
    expect(byId(rows, "cam-90")).toMatchObject({ t: 3, p: B, fov: 30 });
    const x = rows.map((row) => row.p[0]);
    expect(x.every((v, i) => !i || v >= x[i - 1])).toBe(true);
    expect(x[31] - x[30]).toBeLessThan(x[61] - x[60]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a flight covers its path from rest to rest, following the speed keys", () => {
  const dir = film();
  try {
    const speed: [number, number][] = [
      [0, 0],
      [0.5, 8],
      [2, 0],
    ];
    bakeCamera(
      { fly: flight({ from: 0, to: 2, path: [A, [4, 3, 8], B], speed, look: LOOK, fov: 45 }) },
      { film: dir },
    );
    const rows = read(dir);
    expect([rows[0].p, rows.at(-1).p]).toEqual([A, B]);
    const step = rows.slice(1).map((row, i) => Math.hypot(...row.p.map((v: number, k: number) => v - rows[i].p[k])));
    const fastest = step.indexOf(Math.max(...step));
    expect(fastest).toBeGreaterThan(8);
    expect(fastest).toBeLessThan(24);
    expect(step[0]).toBeLessThan(step[fastest] / 5);
    expect(step.at(-1)).toBeLessThan(step[fastest] / 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a rebake replaces every baked key, names the edited ones and keeps what Studio added", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const studio = openTimelineFile(dir, CAM, CamTimeline);
    const before = studio.read()!;
    const edited = before.data.map((row: any) =>
      row.id === "cam-15" ? { ...row, p: [1, 5, 10] } : row,
    );
    edited.push({ id: "by-hand", t: 5, p: A, l: LOOK, fov: 50 });
    expect(studio.write(before.version, edited, { actor: "person" })).toMatchObject({
      version: expect.any(String),
    });

    const report = bakeCamera({ cam: move([9, 2, 10]) }, { film: dir });

    const rows = read(dir);
    expect(byId(rows, "cam-90").p).toEqual([9, 2, 10]);
    expect(byId(rows, "cam-15").p).toEqual(A);
    expect(byId(rows, "by-hand").t).toBe(5);
    expect(report.join("\n")).toMatch(/dropped[^\n]*cam-15/i);
    expect(readFileSync(join(dir, ".studio/bake-dropped.jsonl"), "utf8")).toContain("[1,5,10]");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const later = (from: number) =>
  stops([
    [from, A, LOOK, 40],
    [from + 1, A, LOOK, 40],
    [from + 3, B, LOOK, 30],
  ]);

test("a retimed track leaves no edited key at its new frame numbers", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    editInStudio(dir, moveKey("cam-60", [1, 5, 10]));

    const report = bakeCamera({ cam: later(2) }, { film: dir }).join("\n");

    expect(read(dir).filter((row) => row.p[1] === 5)).toEqual([]);
    expect(report).toMatch(/dropped[^\n]*cam-60/i);
    expect(openTimelineFile(dir, CAM, CamTimeline).read()!.data).toEqual(read(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the baked move eases through a key Studio added inside it, not across a cut", () => {
  const dir = film();
  try {
    const tracks = {
      cam: move(),
      next: stops(
        [
          [3, B, LOOK, 30],
          [4, B, LOOK, 30],
        ],
        { cut: true },
      ),
    };
    bakeCamera(tracks, { film: dir });
    const t = 2.9167;
    const { p } = cameraAt(t, read(dir));
    const added = { id: "person", t, p: [p.x, p.y + 2, p.z], l: LOOK, fov: 30, wave: 0 };
    editInStudio(dir, (rows) => [...rows, added].toSorted((a, b) => a.t - b.t));

    const report = bakeCamera(tracks, { film: dir }).join("\n");

    const rows = read(dir);
    const height = (at: number) => cameraAt(at, rows).p.y;
    const frames = Array.from({ length: 180 }, (_, i) => height(i / 60));
    expect(Math.max(...frames.slice(1).map((y, i) => Math.abs(y - frames[i]!)))).toBeLessThan(0.1);
    expect(height(t)).toBeCloseTo(4, 3);
    expect([height(1), height(3), height(3.5)]).toEqual([2, 2, 2]);
    expect(report).toMatch(/bent[^\n]*person/i);
    bakeCamera(tracks, { film: dir });
    expect(read(dir)).toEqual(rows);

    const long = { id: "long-lens", t: 0.5167, p: A, l: LOOK, mm: 85 };
    editInStudio(dir, (now) => [...now, long].toSorted((a, b) => a.t - b.t));
    expect(bakeCamera(tracks, { film: dir }).join("\n")).toMatch(/WARNING[^\n]*cannot follow long-lens/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shortening a track removes its last keys, edited or not", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    editInStudio(dir, moveKey("cam-90", [1, 5, 10]));

    const report = bakeCamera(
      {
        cam: stops([
          [0, A, LOOK, 40],
          [2, B, LOOK, 30],
        ]),
      },
      { film: dir },
    );

    expect(read(dir).at(-1)).toMatchObject({ id: "cam-60", t: 2 });
    expect(report.join("\n")).toMatch(/dropped[^\n]*cam-90/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renaming or removing a track leaves none of its keys behind", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move(), tail: later(4) }, { film: dir });

    bakeCamera({ wide: later(1) }, { film: dir });

    expect(read(dir).filter((row) => !row.id.startsWith("wide-"))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a key the bake did not write is never deleted: it stops and names it", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const hand = { id: "by-hand", t: 3, p: A, l: LOOK, fov: 50 };
    writeFileSync(join(dir, CAM), JSON.stringify([...read(dir), hand]));

    expect(() => bakeCamera({ cam: move() }, { film: dir })).toThrow("by-hand");

    expect(read(dir)).toHaveLength(92);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a hand key outside the tracks' spans stays where it is", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const hand = { id: "by-hand", t: 8, p: A, l: LOOK, fov: 50 };
    writeFileSync(join(dir, CAM), JSON.stringify([...read(dir), hand]));

    bakeCamera({ cam: move() }, { film: dir });

    expect(byId(read(dir), "by-hand")).toEqual(hand);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a relative film folder bakes again and again", () => {
  const dir = film();
  try {
    const here = relative(process.cwd(), dir);
    bakeCamera({ cam: move() }, { film: here });
    expect(bakeCamera({ cam: move() }, { film: here })[0]).toContain("91 camera keys");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a key added in Studio takes the place of the baked one, a deleted one comes back", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    const added = { id: "from-studio", t: 3, p: A, l: LOOK, fov: 50 };
    editInStudio(dir, (rows) => [...rows.filter((row) => row.id !== "cam-30"), added]);

    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");

    expect(openTimelineFile(dir, CAM, CamTimeline).read()!.data).toEqual(read(dir));
    expect(read(dir).filter((row) => row.t === 3)).toEqual([added]);
    expect(byId(read(dir), "cam-30").t).toBe(1);
    expect(report).toContain("from-studio");
    expect(report).toContain("cam-30");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tracks that meet share one key, a cut keeps both, and overlaps are refused", () => {
  const dir = film();
  try {
    const still = (from: number, to: number, p: Vec3, cut = false) =>
      stops(
        [
          [from, p, LOOK, 40],
          [to, p, LOOK, 40],
        ],
        { cut },
      );
    bakeCamera({ a: still(0, 1, A), b: still(1, 2, A), c: still(2, 3, B, true) }, { film: dir });
    const rows = read(dir);
    expect(rows.filter((row) => row.t === 1).map((row) => row.id)).toEqual(["b-0"]);
    expect(rows.filter((row) => row.t === 2).map((row) => [row.id, !!row.cut])).toEqual([
      ["b-30", false],
      ["c-0", true],
    ]);
    expect(() => bakeCamera({ a: still(0, 2, A), b: still(1, 3, B) }, { film: dir })).toThrow(
      "overlap",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the bake reports camera speed and turn without a browser", () => {
  const dir = film();
  try {
    printed.mockClear();
    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");
    expect(printed.mock.calls).toEqual([[report]]);
    expect(report).toContain("m/s");
    expect(report).toContain("°/s");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a gap between tracks and the rows kept outside them are said in the report", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir });
    writeFileSync(join(dir, CAM), JSON.stringify([...read(dir), { id: "outro", t: 9, p: A, l: LOOK, fov: 40 }]));

    const report = bakeCamera({ cam: move(), tail: later(5) }, { film: dir }).join("\n");

    expect(report).toMatch(/GAP 3\.00-5\.00[^\n]*cam[^\n]*tail/);
    expect(report).toMatch(/outside the tracks[^\n]*outro at 9 s/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("key times that all miss their flight are refused, naming the clock", () => {
  const spec = { from: 12, to: 16, path: [A, B], look: LOOK, fov: 40 };
  const early: [number, number][] = [
    [0, 40],
    [4, 20],
  ];
  expect(() => flight({ ...spec, fov: early })).toThrow(/flight fov[^]*scene seconds/);
  expect(() => flight({ ...spec, speed: early })).toThrow("flight speed");
  expect(() =>
    flight({
      ...spec,
      look: [
        [17, LOOK],
        [18, B],
      ],
    }),
  ).toThrow("flight look");
  expect(flight({ ...spec, fov: [[10, 30], [12, 40]] }).pose(13).fov).toBe(40);
});

test("spans on anchored keys are left out of the motion figures, not read from bare offsets", () => {
  const at = (t: number, p: unknown) => ({ t, p, l: LOOK, fov: 40, motion: "linear", ease: "linear", wave: 0 });
  const held = { target: "Barrel", offset: [0, 0, 0.5] };
  const keys = [at(0, [0, 2, 10]), at(1, [1, 2, 10]), at(2, held), at(3, held), at(4, [2, 2, 10])];

  const report = cameraMotionReport(keys, { pkg: { "live-studio": { ratio: "9:16" } } }).join("\n");

  expect(report).toContain("peak 1.00 m/s");
  expect(report).toMatch(/1\.00-4\.00 s left out/);
  expect(report).not.toContain("POP");
});

test("a stop may be a whole pose, as the see() and framePoint() helpers return it", () => {
  const dir = film();
  try {
    bakeCamera(
      {
        cam: stops([
          [0, { p: A, l: LOOK, fov: 40 }],
          [1, { p: B, l: LOOK, fov: 30 }],
        ]),
      },
      { film: dir },
    );
    expect(read(dir).at(-1)).toMatchObject({ p: B, l: LOOK, fov: 30 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each track bakes its own optics, hands none to the next, and refuses what it cannot carry", () => {
  const dir = film();
  try {
    bakeCamera(
      {
        close: stops(
          [
            [0, A, LOOK, 40],
            [1, { p: A, l: LOOK, fov: 40, fstop: 2 }],
          ],
          { focus: "king.head", handheld: "THE_CLOSEUP" },
        ),
        wide: flight({ from: 2, to: 3, path: [A, B], look: LOOK, mm: 50 }),
      },
      { film: dir },
    );
    const rows = read(dir);
    expect(cameraAt(1, rows)).toMatchObject({ fstop: 2, focus: "king.head" });
    expect(cameraAt(1, rows).handheld).toBe("THE_CLOSEUP");
    expect(cameraAt(2.5, rows).sample).toMatchObject({ fstop: 0, focus: null, handheld: false, mm: 50 });
    expect(() => stops([[0, { p: A, l: LOOK, fov: 40, ease: "in" } as never]])).toThrow("ease");
    const spec = { from: 0, to: 1, path: [A, B], look: LOOK, fov: 40, wave: 0.5 };
    expect(() => flight(spec)).toThrow("wave");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a flight may keep the lens still and only pan", () => {
  const dir = film();
  try {
    const look: [number, Vec3][] = [
      [0, LOOK],
      [1, [3, 1, 0]],
    ];
    bakeCamera(
      { pan: flight({ from: 0, to: 1, path: [A, A], look, fov: 40 }) },
      { film: dir },
    );
    expect(read(dir).every((row) => row.p.join() === A.join())).toBe(true);
    expect(read(dir).at(-1).l).toEqual([3, 1, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a sudden change of lens speed where tracks join is named, an eased one is not", () => {
  const dir = film();
  try {
    const rest = stops([
      [0, A, LOOK, 40],
      [1, A, LOOK, 40],
    ]);
    const away = (speed?: [number, number][]) =>
      flight({ from: 1, to: 3, path: [A, [40, 2, 10]], speed, look: LOOK, fov: 40 });

    const sudden = bakeCamera(
      {
        rest,
        go: away([
          [1, 20],
          [2, 60],
          [3, 0],
        ]),
      },
      { film: dir },
    ).join("\n");
    expect(sudden).toMatch(/JOIN 1\.00: rest to go/);

    expect(bakeCamera({ rest, go: away() }, { film: dir }).join("\n")).not.toContain("JOIN");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("baking outside a film folder is refused instead of writing there", () => {
  const dir = film();
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ workspaces: ["films/*"] }));
    expect(() => bakeCamera({ cam: move() }, { film: dir })).toThrow("film folder");
    expect(existsSync(join(dir, CAM))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
