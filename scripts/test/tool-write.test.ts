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
