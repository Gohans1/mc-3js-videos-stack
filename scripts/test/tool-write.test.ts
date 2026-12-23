import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SoundTimeline } from "../../packages/live-studio/src/contract.ts";
import { openTimelineFile } from "../../packages/live-studio/src/timeline_file.mjs";
import { openToolEdit } from "../../packages/live-studio/src/tool-write.ts";

type Row = { name: string; at: number; gain: number };
type Sound = { beds: never[]; sfx: Row[] };

const REL = "src/timeline/audio.json";
let film: string;
const file = () => join(film, REL);
const onDisk = () => JSON.parse(readFileSync(file(), "utf8")) as Sound;
const studio = () => openTimelineFile(film, REL, SoundTimeline);
const personSets = (row: number, gain: number) => {
  const sound = studio();
  const current = sound.read()!;
  const data = structuredClone(current.data) as Sound;
  data.sfx[row]!.gain = gain;
  sound.write(current.version, data);
};
const toolSets = (row: number, at: number) => {
  const edit = openToolEdit(film, REL);
  edit.write((data: Sound) => {
    data.sfx[row]!.at = at;
    return data;
  });
  return edit.notes.join("\n");
};

beforeEach(() => {
  film = mkdtempSync(join(tmpdir(), "tool-write-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeFileSync(
    file(),
    JSON.stringify({
      beds: [],
      sfx: [
        { name: "door", at: 1, gain: 0 },
        { name: "step", at: 2, gain: 0 },
      ],
    }),
  );
});

afterEach(() => rmSync(film, { recursive: true, force: true }));

test("a person's edit on a row the command did not write stays protected after it", () => {
  personSets(0, -6);
  toolSets(1, 3);

  writeFileSync(file(), JSON.stringify({ ...onDisk(), sfx: [{ name: "door", at: 1, gain: 0 }] }));
  studio().read();

  expect(onDisk().sfx.map((r) => [r.name, r.at, r.gain])).toEqual([
    ["door", 1, -6],
    ["step", 3, 0],
  ]);
});

test("a row typed into the file that a saved value takes back is named with the way to keep it", () => {
  personSets(0, -6);
  const typed = onDisk();
  typed.sfx.push({ name: "bell", at: 4, gain: 0 });
  writeFileSync(file(), JSON.stringify(typed));

  const notes = toolSets(1, 3);

  expect(notes).toMatch(/"bell".*bun run collab write sound/s);
});

test("a row deleted from the file that Studio's saved state brings back is named", () => {
  personSets(0, -6);
  writeFileSync(file(), JSON.stringify({ ...onDisk(), sfx: [onDisk().sfx[1]] }));

  const notes = toolSets(0, 3);

  expect(onDisk().sfx.map((r) => r.name)).toContain("door");
  expect(notes).toMatch(/put back.*"door"/s);
});

test("replacing a saved value names the sound and its second", () => {
  personSets(0, -6);

  const notes = toolSets(0, 5);

  expect(notes).toMatch(/rewrote.*door at 1 s/);
  expect(notes).not.toContain("#");
});

test("adding to saved rows without changing them is not called a rewrite", () => {
  personSets(0, -6);

  const edit = openToolEdit(film, REL);
  edit.write((data: { sfx: Record<string, unknown>[] }) => {
    data.sfx[0]!.cue = "open";
    return data;
  });

  expect(edit.notes.join("\n")).not.toMatch(/rewrote/);
});

test("nothing is written until the edit is committed", () => {
  personSets(0, -6);
  writeFileSync(file(), JSON.stringify({ ...onDisk(), sfx: [{ name: "door", at: 1, gain: 0 }] }));
  const typed = readFileSync(file(), "utf8");

  openToolEdit(film, REL);

  expect(readFileSync(file(), "utf8")).toBe(typed);
});
