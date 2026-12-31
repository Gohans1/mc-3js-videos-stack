import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { openSoundKit } from "../../packages/live-studio/src/sound-kit.mjs";
import { type Entry, run as findRun } from "../find";

const noStars = favoriteLists(join(tmpdir(), "sound-kit-find-no-favs"));

const SAMPLE_ENTRIES: Entry[] = [
  { kind: "bgm", id: "bgm-tense-pulse", cat: "tense", title: "Tense Synth Pulse", about: "driving curious synth", src: "openfilm", secs: 90, data: { seconds: 90 } },
  { kind: "bgm", id: "bgm-cheesy-circus", cat: "playful", title: "Cheesy Circus Loop", about: "clown brass", src: "mixkit", secs: 60, data: { seconds: 60 } },
  { kind: "sfx", id: "whoosh-fast-air", cat: "transitions", title: "Fast Air Whoosh", about: "clean whip", src: "mixkit", secs: 0.45, data: { seconds: 0.45, family: "whoosh-air", variant: 1 } },
  { kind: "sfx", id: "whoosh-fast-air-2", cat: "transitions", title: "Fast Air Whoosh 2", about: "clean whip", src: "mixkit", secs: 0.48, data: { seconds: 0.48, family: "whoosh-air", variant: 2 } },
  { kind: "sfx", id: "whoosh-sword-foil", cat: "transitions", title: "Fencing Foil Swoosh", about: "sword fight", src: "sonniss", secs: 0.6, data: { seconds: 0.6 } },
  { kind: "sfx", id: "pop-crisp-ui", cat: "clicks", title: "Crisp Bubble Pop", about: "clean UI", src: "mixkit", secs: 0.18, data: { seconds: 0.18 } },
  { kind: "mocap", id: "walk-idle", cat: "stand>stand", title: "Walk Idle", about: "idle", src: "mixamo", secs: 2, data: { seq: ["stand", "stand"] } },
];

test("find --kit excludes ban/pass, keeps --include-banned/--show/--unstar/--core-kit, and validates flags", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sound-kit-find-"));
  const kit = openSoundKit(join(dir, "core.json"));
  const favLists = favoriteLists(join(dir, "favs"));
  try {
    kit.setItem({ id: "whoosh-fast-air-2", category: "whoosh", status: "core", addedBy: "human" });
    kit.setItem({ id: "whoosh-sword-foil", category: "whoosh", status: "ban", addedBy: "human" });
    kit.setItem({ id: "pop-crisp-ui", category: "pop-ui", status: "pass", addedBy: "human" });
    favLists.open("default").set({ kind: "sounds", id: "whoosh-sword-foil", on: true });

    const folded = await findRun(["air", "whoosh"], SAMPLE_ENTRIES, undefined, undefined, favLists, undefined, kit);
    expect(folded).toContain("whoosh-fast-air");
    expect(folded).not.toContain("whoosh-sword-foil");
    expect(await findRun(["sword", "--include-banned"], SAMPLE_ENTRIES, undefined, undefined, favLists, undefined, kit)).toContain("kit:ban");
    expect(await findRun(["--core-kit"], SAMPLE_ENTRIES, undefined, undefined, favLists, undefined, kit)).toContain("whoosh-fast-air");
    expect(await findRun(["--kit", "pop"], SAMPLE_ENTRIES, undefined, undefined, favLists, undefined, kit)).toContain("did you mean --kit pop-ui?");

    await findRun(["--unstar", "whoosh-sword-foil"], SAMPLE_ENTRIES, undefined, undefined, favLists, undefined, kit);
    expect(favLists.open("default").read().sounds).toEqual([]);
    expect(await findRun(["--kit", "pop-ui"], SAMPLE_ENTRIES, undefined, undefined, noStars, undefined, kit)).not.toContain("pop-crisp-ui");
    await assert.rejects(findRun(["--kit", "--kind", "block"], SAMPLE_ENTRIES, undefined, undefined, noStars, undefined, kit), /filters sounds only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
