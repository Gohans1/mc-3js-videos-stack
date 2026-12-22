import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bakeCamera, flight, stops, type Vec3 } from "../src/camera-bake";
import { CamTimeline, problems, ShotsTimeline } from "../src/contract";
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

const editInStudio = (dir: string, change: (rows: any[]) => any[]) => {
  const studio = openTimelineFile(dir, CAM, CamTimeline);
  const { version, data } = studio.read()!;
  expect(studio.write(version, change(data), { actor: "person" })).toHaveProperty("version");
};
const moveKey = (id: string, p: Vec3) => (rows: any[]) =>
  rows.map((row) => (row.id === id ? { ...row, p } : row));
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
      bake: { id: "shot-back-door", t: 2, name: "Back door", what: "he turns" },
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

test("a shot retimed in Studio follows the script once the script retimes it, and says so", () => {
  const dir = film();
  try {
    const file = "src/timeline/shots.json";
    const shots = (second: number): [number, string][] => [
      [0, "The leap"],
      [second, "Back door"],
    ];
    bakeCamera({ cam: move() }, { film: dir, shots: shots(1.5) });
    const studio = openTimelineFile(dir, file, ShotsTimeline);
    const { version, data } = studio.read()!;
    studio.write(version, [data[0], { ...data[1], t: 2.5 }], { actor: "person" });
    const startsAt = () => JSON.parse(readFileSync(join(dir, file), "utf8"))[1].t;

    bakeCamera({ cam: move() }, { film: dir, shots: shots(1.5) });
    expect(startsAt()).toBe(2.5);

    const report = bakeCamera({ cam: move() }, { film: dir, shots: shots(2) }).join("\n");
    expect(startsAt()).toBe(2);
    expect(report).toMatch(/dropped[^\n]*shot-back-door/i);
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

const SHOTS = "src/timeline/shots.json";
const readShots = (dir: string): any[] => JSON.parse(readFileSync(join(dir, SHOTS), "utf8"));

test("what the script takes out of a shot leaves it, and nobody is told of edits they never made", () => {
  const dir = film();
  try {
    const more = { transition: { fx: "dissolve", len: 0.4 } };
    bakeCamera(
      { cam: move() },
      { film: dir, shots: [[0, "The leap"], [1.5, "Back door", "he turns", more]] },
    );
    const plain = bakeCamera(
      { cam: move() },
      { film: dir, shots: [[0, "The leap"], [1.5, "Back door"]] },
    ).join("\n");
    expect(readShots(dir)[1]).not.toHaveProperty("what");
    expect(readShots(dir)[1]).not.toHaveProperty("transition");

    const renamed = bakeCamera(
      { cam: move() },
      { film: dir, shots: [[0, "The leap"], [1.5, "Front door"]] },
    ).join("\n");
    expect(readShots(dir).map((row) => row.name)).toEqual(["The leap", "Front door"]);
    expect(`${plain}\n${renamed}`).not.toContain("DROPPED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a field changed in Studio stays while the script changes other fields of that shot", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir, shots: [[0, "The leap", "he jumps"]] });
    const studio = openTimelineFile(dir, SHOTS, ShotsTimeline);
    const { version, data } = studio.read()!;
    studio.write(version, [{ ...(data as any[])[0], what: "he falls" }], { actor: "person" });

    const report = bakeCamera(
      { cam: move() },
      { film: dir, shots: [[0.5, "The leap", "he jumps"]] },
    ).join("\n");

    expect(readShots(dir)[0]).toMatchObject({ t: 0.5, what: "he falls" });
    expect(report).not.toContain("DROPPED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bake the shots refuse writes nothing, so the camera's dropped edits are still named later", () => {
  const dir = film();
  try {
    const shots: [number, string][] = [
      [0, "The leap"],
      [1.5, "Back door"],
    ];
    bakeCamera({ cam: move() }, { film: dir, shots });
    editInStudio(dir, moveKey("cam-60", [1, 5, 10]));
    const before = readFileSync(join(dir, CAM), "utf8");

    expect(() =>
      bakeCamera({ cam: move([9, 2, 10]) }, { film: dir, shots: [shots[0]!, [0, "Same second"]] }),
    ).toThrow(SHOTS);

    expect(readFileSync(join(dir, CAM), "utf8")).toBe(before);
    expect(bakeCamera({ cam: move([9, 2, 10]) }, { film: dir, shots }).join("\n")).toMatch(
      /dropped[^\n]*cam-60/i,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const templated = () => {
  const dir = film();
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { ratio: "9:16", template: "real-film" } }),
  );
  for (const rel of [CAM, SHOTS])
    copyFileSync(join(import.meta.dirname, "../../../templates/real-film", rel), join(dir, rel));
  return dir;
};

test("the first bake takes over the template's camera and shots while nobody has touched them", () => {
  const dir = templated();
  try {
    bakeCamera({ cam: move() }, { film: dir, shots: [[0, "The leap"]] });

    expect(read(dir)).toHaveLength(91);
    expect(readShots(dir).map((row) => row.id)).toEqual(["shot-the-leap"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hand-written rows in both files are named in one refusal", () => {
  const dir = templated();
  try {
    for (const rel of [CAM, SHOTS]) {
      const rows = JSON.parse(readFileSync(join(dir, rel), "utf8"));
      writeFileSync(join(dir, rel), JSON.stringify([{ ...rows[0], t: 0.5 }, ...rows.slice(1)]));
    }

    expect(() => bakeCamera({ cam: move() }, { film: dir, shots: [[0, "The leap"]] })).toThrow(
      /cam\.json[^]*shots\.json/,
    );
    expect(read(dir)).toHaveLength(6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
