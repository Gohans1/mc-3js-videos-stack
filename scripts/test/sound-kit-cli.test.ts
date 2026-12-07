import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { favoriteLists, openFavorites } from "../../packages/live-studio/src/favorites.mjs";
import { openSoundKit } from "../../packages/live-studio/src/sound-kit.mjs";
import { type Entry, run as findRun } from "../find";
import { runSoundKitCli } from "../sound-kit";

const SCRIPT_PATH = resolve(import.meta.dir, "../sound-kit.ts");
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

const SAMPLE_LIBRARY = SAMPLE_ENTRIES.filter((x) => x.kind !== "mocap").map((x) => ({
  name: x.id,
  kind: x.kind,
  category: x.cat,
  title: x.title,
  for: x.about,
  seconds: Number(x.secs ?? 1),
  source: x.src ?? "mixkit",
  family: x.data?.family,
}));

test("sound:kit CRUD, preserve core/ban defaults, --skip-existing, and atomic validation errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sound-kit-crud-"));
  const kitFile = join(dir, "core.json");
  try {
    const kit = openSoundKit(kitFile);
    kit.setItem({ id: "whoosh-fast-air", category: "impact", status: "core", addedBy: "human" });
    kit.setItem({ id: "whoosh-sword-foil", category: "whoosh", status: "ban", addedBy: "human" });

    await runSoundKitCli(["add", "whoosh-fast-air", "whoosh-sword-foil", "pop-crisp-ui", "--tags", "short,whip", "--note", "-crisp"], { kitFile, library: SAMPLE_LIBRARY });
    const items = kit.read().items;
    expect(items["whoosh-fast-air"]?.category).toBe("impact");
    expect(items["whoosh-fast-air"]?.status).toBe("core");
    expect(items["whoosh-sword-foil"]?.status).toBe("ban");
    expect(items["pop-crisp-ui"]?.status).toBe("inbox");

    await runSoundKitCli(["set", "whoosh-fast-air", "--status", "core", "--tags", ""], { kitFile, library: SAMPLE_LIBRARY });
    expect(kit.read().items["whoosh-fast-air"]?.tags).toEqual([]);
    const favoritesFile = join(dir, "favorites.json");
    openFavorites(favoritesFile).set({ kind: "sounds", id: "whoosh-fast-air", on: true });
    expect(await runSoundKitCli(["list", "--category", "impact", "--status", "core"], { kitFile, library: SAMPLE_LIBRARY, favoritesFile })).toContain("★ whoosh-fast-air");
    const listJson = JSON.parse(await runSoundKitCli(["list", "--json"], { kitFile, library: SAMPLE_LIBRARY, favoritesFile }));
    expect(listJson.items.find((item: { id: string }) => item.id === "whoosh-fast-air")).toMatchObject({ favorite: true });
    await assert.rejects(runSoundKitCli(["set", "whoosh-fast-air", "--tier", "1"], { kitFile, favoritesFile }), /Unknown option "--tier"/);

    const skipRes = JSON.parse(await runSoundKitCli(["add", "whoosh-fast-air", "bgm-tense-pulse", "--skip-existing", "--json"], { kitFile, library: SAMPLE_LIBRARY }));
    expect(skipRes).toMatchObject({ skipped: 1, added: 1 });

    await assert.rejects(runSoundKitCli(["remove", "whoosh-fast-air", "__proto__"], { kitFile, library: SAMPLE_LIBRARY }), /Invalid sound id/);
    expect(kit.read().items["whoosh-fast-air"]).toBeDefined();

    const remJson = JSON.parse(await runSoundKitCli(["remove", "whoosh-sword-foil", "--json"], { kitFile, library: SAMPLE_LIBRARY }));
    expect(remJson.removed).toEqual(["whoosh-sword-foil"]);
    const badNote = Bun.spawnSync([process.execPath, SCRIPT_PATH, "add", "whoosh-fast-air", "--category", "whoosh", "--note", "x".repeat(300)]);
    expect(badNote.exitCode).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sound:kit ab tray guards, decisions, recommend, similar, and balanced BGM seeding", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sound-kit-ab-"));
  const kitFile = join(dir, "core.json");
  try {
    await assert.rejects(runSoundKitCli(["ab", "pick", "whoosh-fast-air", "--category", "whoosh"], { kitFile, library: SAMPLE_LIBRARY }), /empty/);
    await assert.rejects(runSoundKitCli(["ab", "set", "s1", "s2", "s3", "s4", "s5"], { kitFile, library: SAMPLE_LIBRARY }), /at most 4/);
    await runSoundKitCli(["ab", "set", "whoosh-fast-air", "whoosh-sword-foil"], { kitFile, library: SAMPLE_LIBRARY });
    await assert.rejects(runSoundKitCli(["ab", "pick", "typo", "--category", "whoosh"], { kitFile, library: SAMPLE_LIBRARY }), /not in the A\/B tray/);

    await runSoundKitCli(["ab", "pick", "whoosh-fast-air", "--category", "whoosh", "--ban-losers", "--reason", "sword weird", "--context", "whip pan"], { kitFile, library: SAMPLE_LIBRARY });
    expect(await runSoundKitCli(["decisions"], { kitFile, library: SAMPLE_LIBRARY })).toContain("sword weird");
    expect(JSON.parse(await runSoundKitCli(["recommend", "--category", "whoosh", "--json"], { kitFile, library: SAMPLE_LIBRARY, semanticDb: join(dir, "none.sqlite") })).picks[0].id).toBe("whoosh-fast-air");
    await assert.rejects(runSoundKitCli(["similar", "whoosh-fast-air", "--category", "impact"], { kitFile, library: SAMPLE_LIBRARY, semanticDb: join(dir, "none.sqlite") }), /requires --stage/);

    const rich = [...SAMPLE_LIBRARY, ...["lofi", "cinematic", "upbeat", "warm", "electronic", "tense"].map((cat, i) => ({ name: `bgm-${i}`, kind: "bgm", category: cat, title: cat, seconds: 60, source: "openfilm" }))];
    const dry = JSON.parse(await runSoundKitCli(["seed", "--per-category", "7", "--dry-run", "--json"], { kitFile: join(dir, "seed.json"), library: rich }));
    expect(new Set(dry.items.filter((x: { category: string }) => x.category === "bgm").map((x: { tags: string[] }) => x.tags[0])).size).toBe(7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
