import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bakeCamera, flight, stops, type Vec3 } from "../src/camera-bake";
import { CamTimeline, problems } from "../src/contract";
import { openTimelineFile } from "../src/timeline_file.mjs";

const CAM = "src/timeline/cam.json";
const film = () => {
  const dir = mkdtempSync(join(tmpdir(), "bake-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { ratio: "9:16" } }));
  return dir;
};
const read = (dir: string): any[] => JSON.parse(readFileSync(join(dir, CAM), "utf8"));
const byId = (rows: any[], id: string) => rows.find((row) => row.id === id);

const A: Vec3 = [0, 2, 10];
const B: Vec3 = [8, 2, 10];
const LOOK: Vec3 = [0, 1, 0];
const move = (end: Vec3 = B) =>
  stops([
    [0, A, LOOK, 40],
    [1, A, LOOK, 40],
    [3, end, LOOK, 30],
  ]);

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

test("a rebake keeps row ids, keys outside its span and edits made in the studio", () => {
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
    expect(byId(rows, "cam-15").p).toEqual([1, 5, 10]);
    expect(byId(rows, "by-hand").t).toBe(5);
    expect(report.join("\n")).toContain("cam-15");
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
    const report = bakeCamera({ cam: move() }, { film: dir }).join("\n");
    expect(report).toContain("m/s");
    expect(report).toContain("°/s");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shots are written with ids from their names, keeping what was added to them", () => {
  const dir = film();
  try {
    const shots: [number, string, string][] = [
      [0, "The leap", "he jumps"],
      [1.5, "Back door", "he turns"],
    ];
    bakeCamera({ cam: move() }, { film: dir, shots });
    const file = join(dir, "src/timeline/shots.json");
    const first = JSON.parse(readFileSync(file, "utf8"));
    expect(first.map((row: any) => row.id)).toEqual(["shot-the-leap", "shot-back-door"]);
    writeFileSync(file, JSON.stringify(first.map((row: any) => ({ ...row, framing: "wide" }))));

    bakeCamera({ cam: move() }, { film: dir, shots: [shots[0]!, [2, "Back door", "he turns"]] });

    expect(JSON.parse(readFileSync(file, "utf8"))[1]).toEqual({
      id: "shot-back-door",
      t: 2,
      name: "Back door",
      what: "he turns",
      framing: "wide",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
