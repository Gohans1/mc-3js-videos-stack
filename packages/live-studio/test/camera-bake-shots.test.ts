import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { bakeCamera, stops } from "../src/camera-bake";
import { CamTimeline, ShotsTimeline } from "../src/contract";
import { openTimelineFile } from "../src/timeline_file.mjs";
import { A, B, CAM, editInStudio, film, filmCli, LOOK, move, moveKey, read, readShots, SHOTS, templated } from "./helpers/bake-film";

const quiet = spyOn(console, "log").mockImplementation(() => {});
afterAll(() => quiet.mockRestore());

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

test("a person's edit in the way names the delete that works, and the bake runs after it", () => {
  const dir = templated();
  try {
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
    const tracks = {
      cam: stops([
        [0, A, LOOK, 40],
        [8, B, LOOK, 30],
      ]),
    };
    const id = read(dir)[0].id;
    editInStudio(dir, moveKey(id, [1, 1, 1]));

    expect(() => bakeCamera(tracks, { film: dir })).toThrow(
      new RegExp(`1 key\\(s\\)[^]*person's edits[^]*film cam delete --id <id>`),
    );
    const cli = join(import.meta.dirname, "../film.mjs");
    const gone = Bun.spawnSync([process.execPath, cli, "cam", "delete", "--id", id], { cwd: dir });
    expect(gone.exitCode).toBe(0);
    bakeCamera(tracks, { film: dir });

    expect(read(dir).map((row) => row.id.split("-")[0])).toEqual(Array(241).fill("cam"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("when every key is in the way the refusal says how to get past the last one", () => {
  const dir = film();
  try {
    writeFileSync(join(dir, CAM), JSON.stringify([{ id: "only", t: 0.5, p: A, l: LOOK, fov: 50 }]));
    openTimelineFile(dir, CAM, CamTimeline).read();
    editInStudio(dir, moveKey("only", [1, 1, 1]));

    expect(() => bakeCamera({ cam: move() }, { film: dir })).toThrow("film cam move --id <id> --to 4");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
    const cli = join(import.meta.dirname, "../film.mjs");
    const moved = Bun.spawnSync([process.execPath, cli, "cam", "move", "--id", "only", "--to", "4"], { cwd: dir });
    expect(moved.exitCode).toBe(0);
    bakeCamera({ cam: move() }, { film: dir });
    const gone = Bun.spawnSync([process.execPath, cli, "cam", "delete", "--id", "only"], { cwd: dir });
    expect(gone.exitCode).toBe(0);
    bakeCamera({ cam: move() }, { film: dir });
    expect(read(dir).at(-1)).toMatchObject({ id: "cam-90", t: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("when every shot is a person's edit the refusal gives a way past the last one", () => {
  const dir = film();
  try {
    const file = join(dir, SHOTS);
    writeFileSync(file, JSON.stringify([{ id: "one", t: 0, name: "One" }, { id: "two", t: 2, name: "Two" }]));
    openTimelineFile(dir, SHOTS, ShotsTimeline).read();
    const studio = openTimelineFile(dir, SHOTS, ShotsTimeline);
    const { version, data } = studio.read()!;
    studio.write(version, (data as any[]).map((row) => ({ ...row, name: `${row.name}!` })), { actor: "person" });
    const bake = () => bakeCamera({ cam: move() }, { film: dir, shots: [[0, "The leap"]] });

    expect(bake).toThrow("film shots add t=3 name=spare");
    expect(filmCli(dir, "shots", "add", "t=3", "name=spare")).toBe(0);
    for (const id of ["one", "two"]) expect(filmCli(dir, "shots", "delete", "--id", id)).toBe(0);
    rmSync(file);
    bake();

    expect(readShots(dir).map((row) => row.name)).toEqual(["The leap"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a Studio shot at a script shot's second is dropped and named, not stacked on it", () => {
  const dir = film();
  try {
    bakeCamera({ cam: move() }, { film: dir, shots: [[0, "The leap"]] });
    const studio = openTimelineFile(dir, SHOTS, ShotsTimeline);
    const { version, data } = studio.read()!;
    studio.write(version, [...(data as any[]), { id: "mine", t: 1.5, name: "Mine" }], {
      actor: "person",
    });

    const report = bakeCamera(
      { cam: move() },
      { film: dir, shots: [[0, "The leap"], [1.5, "Back door"]] },
    ).join("\n");

    expect(readShots(dir).map((row) => row.name)).toEqual(["The leap", "Back door"]);
    expect(report).toMatch(/dropped[^\n]*mine/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("two shots whose names give one id are refused, so an edit cannot move to the other", () => {
  const dir = film();
  try {
    const shots: [number, string][] = [
      [0, "Back door"],
      [1.5, "back-door"],
    ];
    expect(() => bakeCamera({ cam: move() }, { film: dir, shots })).toThrow("back-door");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
