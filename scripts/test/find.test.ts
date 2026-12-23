import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { assetInfo } from "../../packages/live-studio/src/asset-recipes.mjs";
import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { openSoundKit } from "../../packages/live-studio/src/sound-kit.mjs";
import { openSound } from "../../packages/live-studio/src/sound.mjs";
import { faceEntries } from "../search/faces.ts";
import { particleEntries } from "../search/vanilla-effects.ts";
import { EMITTER_PRESETS, PARTICLE_PRESETS } from "../../packages/film-stage/src/particles.ts";
import { LOCAL } from "../vault.mjs";
import {
  actingBeatEntries,
  allEntries,
  type Entry,
  FindError,
  keywordSearch,
  markStarred,
  mocapEntries,
  presetEntries,
  rank,
  run,
  soundEntries,
} from "../find.ts";

const e = (id: string, title = id, desc = "", kind = "sfx", category = "impacts"): Entry => ({
  id,
  title,
  about: desc,
  kind,
  cat: category,
  src: "vault",
});

const noJev = async () => {
  throw new Error("Jev should not be called");
};

test("rank and keywordSearch order name matches, camelCase, plurals, synonyms, and directional words", () => {
  const pool = [
    e("hit-wood", "Wood Hit", "Heavy timber hit"),
    e("ambient", "Cave Echo", "Contains a distant hit echo"),
    e("swing3D", "Swing 3D", "Three-dimensional swing"),
    e("step-in", "Stepping Inside", "Walks into room"),
    e("step-from", "Departing", "Walks from room"),
  ];
  expect(rank(pool, "hit").map((x) => x.id)[0]).toBe("hit-wood");
  expect(keywordSearch(pool, "swing3d").matches.map((x) => x.id)).toContain("swing3D");
  expect(keywordSearch(pool, "stepping").matches.map((x) => x.id)).toContain("step-in");
  expect(rank([e("enemy", "Enemy", "mob")], "enemies").length).toBe(1);
});

test("soundEntries folds family takes and searches by take attributes while keeping unique rows", async () => {
  const raw = [
    { name: "door-1", title: "Door one", category: "doors", family: "door", variant: 1, kind: "sfx", dur: 0.4 },
    { name: "door-2", title: "Door glint", for: "metallic resonance", category: "doors", family: "door", variant: 2, kind: "sfx", dur: 1.5 },
  ];
  const folded = soundEntries(raw, true);
  expect(folded).toHaveLength(1);
  expect(folded[0].id).toBe("door-1");

  const unfolded = soundEntries(raw, false);
  const byGlint = await run(["glint", "--kind", "sfx"], unfolded, noJev);
  expect(byGlint).toContain("door-2");
  const all = await run(["--kind", "sfx"], folded, noJev);
  expect(all).toContain("door-1");
});

test("find filters validate unknown kind/source/options, duplicates, and range contradictions with FindError", async () => {
  const pool = [e("dissolve", "Dissolve", "", "transition", "basic"), e("hit", "Hit")];
  for (const args of [
    ["--kind", "nope"],
    ["--source", "nope"],
    ["--bogus"],
    ["--kind", "sfx", "--kind", "transition"],
    ["--dur", "bad"],
    ["--still", "--moves"],
    ["--jev"],
  ]) {
    await assert.rejects(run(args, pool, noJev), FindError);
  }
  expect(await run(["--help"], pool, noJev)).toContain("bun run find");
});

test("--show reveals paste snippets, openfilm-page details, licence vs source URL, unknown provenance, and close ids", async () => {
  const pool = [e("dissolve", "Dissolve", "", "transition", "basic"), e("farewell", "Farewell", "", "bgm", "sad")];
  const shown = await run(["--show", "dissolve"], pool, noJev);
  expect(shown).toMatch(/"transition": \{"fx": "dissolve"/);
  await assert.rejects(
    run(["--show", "disolve"], pool, noJev),
    (err: unknown) => err instanceof FindError && err.code === 2 && /Close: dissolve/.test(err.message),
  );

  const dir = mkdtempSync(join(tmpdir(), "find-show-"));
  try {
    const file = join(dir, "snow.html");
    writeFileSync(file, "<style>:root{--a:1}</style>");
    const pageOut = await run(
      ["--show", "snow"],
      [
        {
          ...e("snow", "Snow", "Falling flakes", "asset", "effect"),
          src: "openfilm",
          data: { file, format: "openfilm-page", license: "CC0 1.0", url: "https://example.test/LIC" },
        },
      ],
      noJev,
    );
    expect(pageOut).toContain(`file: ${file}`);
    expect(pageOut).toContain("no native timeline lane");
    expect(pageOut).not.toContain("undefined");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const lic = await run(
    ["--show", "farewell"],
    [{ ...pool[1], data: { license: "CC0", licenseUrl: "https://ex/lic", url: "https://ex/a.mp3", origin: "unknown" } }],
    noJev,
  );
  expect(lic).toContain("licence: CC0  https://ex/lic");
  expect(lic).toContain("source: https://ex/a.mp3");
  expect(lic).toContain("not verified recording provenance");
});

test("favorites --fav, --star, and --unstar read and update creator lists", async () => {
  const dir = mkdtempSync(join(tmpdir(), "find-fav-"));
  try {
    writeFileSync(join(dir, "default.json"), JSON.stringify({ sounds: ["boom"], effects: ["transition:dissolve"] }));
    const favs = favoriteLists(dir);
    const pool = [
      e("boom", "Big boom", "", "sfx", "impacts"),
      e("thud", "Boom thud", "", "sfx", "impacts"),
      e("dissolve", "Dissolve", "", "transition", "basic"),
    ];
    const [starred] = markStarred(pool, { sounds: ["boom"], effects: ["transition:dissolve"] });
    expect(starred.fav).toBe(true);

    const onlyFav = await run(["boom", "--fav"], pool, noJev, undefined, favs);
    expect(onlyFav).toContain("boom");
    expect(onlyFav).not.toContain("thud");

    await run(["--star", "thud"], pool, noJev, undefined, favs);
    expect(favs.open("default").read().sounds).toContain("thud");
    await run(["--unstar", "thud"], pool, noJev, undefined, favs);
    expect(favs.open("default").read().sounds).not.toContain("thud");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mocapEntries reads flaw notes, BOM review overrides, skips corrupt JSONL lines safely, and checks fight filter", async () => {
  const dir = mkdtempSync(join(tmpdir(), "find-mocap-"));
  try {
    writeFileSync(
      join(dir, "mixamo.jsonl"),
      [
        JSON.stringify({ ref: "mixamo/Spin_c9c00000", dur: 2, start: "stand", end: "sitFloor", seq: ["crouch", "sitFloor"] }),
        JSON.stringify({ ref: "mixamo/Fixed_c9c00002", dur: 2, start: "stand", end: "stand", seq: [] }),
        JSON.stringify({ ref: "mixamo/Err_c9c00003", error: "bad" }),
      ].join("\n") + "\n",
    );
    writeFileSync(
      join(dir, "sweep_mixamo.jsonl"),
      `${JSON.stringify({ clip: "Spin_c9c00000", s: { "spin forearm L": [90, 1.2] } })}\n`,
    );
    writeFileSync(
      join(dir, "review.json"),
      `\uFEFF${JSON.stringify({ "mixamo/Fixed_c9c00002": { seq: ["crouch", "sitFloor"] } })}`,
    );
    const clips = mocapEntries(dir);
    expect(clips.map((c) => c.id)).toEqual(["mixamo/Spin_c9c00000", "mixamo/Fixed_c9c00002"]);
    expect(clips[0].note).toContain("retarget breaks");

    writeFileSync(join(dir, "mixamo.jsonl"), "{broken\n");
    expect(() => mocapEntries(dir)).toThrow(/mixamo\.jsonl/);

    const walk = e("mixamo/Walking_c9ce0000", "Walking", "", "mocap", "stand");
    const sword = e("mixamo/Sword_Slash_c9ce0001", "Sword Slash", "", "mocap", "stand");
    const out = await run(["sword", "--kind", "mocap"], [sword, walk], noJev);
    expect(out).toContain("--fights");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Jev integration ranks verified hits first, flags unsure votes, falls back on failure, and hides rejected tails", async () => {
  const pool = [e("a", "Door knock"), e("b", "Wood knock"), e("c", "Metal clang")];
  const splitJev = async (_q: string, cands: Entry[]) =>
    cands.map((c, i): [number, Entry, number] => [i === 0 ? 0.5 : 0, c, i === 0 ? 0.5 : 0]);
  const unsureOut = await run(["knock", "--jev"], pool, splitJev);
  expect(unsureOut).toContain("UNSURE");

  const failingJev = async () => {
    throw new Error("boom");
  };
  const fallback = await run(["knock"], pool, failingJev);
  expect(fallback).toContain("Door knock");

  const allNo = async (_q: string, cands: Entry[]) => cands.map((c): [number, Entry, number] => [0.8, c, 0]);
  const rejected = await run(["--jev", "knock"], pool, allNo);
  expect(rejected).toContain("NOT IN THE VAULT");
});

test("find shares soundVault/soundSources resolution & exclusion rules with Studio openSound", () => {
  const film = mkdtempSync(join(tmpdir(), "find-vault-"));
  try {
    mkdirSync(join(film, "my-vault/sfx"), { recursive: true });
    for (const name of ["hit", "bad name"]) {
      const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=d=0.3", join(film, `my-vault/sfx/${name}.wav`)]);
      expect(r.status).toBe(0);
    }
    const conf = { soundTimeline: "audio.json", sfx: "sound", soundVault: "my-vault", soundSources: { hit: "assets/missing.wav" } };
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
    expect(openSound(film, conf)?.library()).toEqual([]);
    expect(allEntries(true, film).filter((x) => ["hit", "bad name"].includes(x.id))).toEqual([]);
  } finally {
    rmSync(film, { recursive: true, force: true });
  }
});

test("render hints pass their flags through the native shell", async () => {
  const dir = mkdtempSync(join(tmpdir(), "find-shell-"));
  try {
    const win = process.platform === "win32";
    writeFileSync(
      join(dir, win ? "bun.cmd" : "bun"),
      win ? '@echo off\r\necho {"args":"%*"}\r\n' : '#!/bin/sh\nprintf \'{"args":"%s"}\\n\' "$*"\n',
      { mode: 0o755 },
    );
    const clip = e("mixamo/Idle_12345678", "Idle", "", "mocap", "stand");
    for (const [id, pool] of [
      ["dissolve", presetEntries()],
      [clip.id, [clip]],
    ] as const) {
      const shown = await run(["--show", id], [...pool], noJev);
      const command = shown.match(/^see it: (.+?)  \(in a film folder\)/m)![1]!.replace(/<[^>]+>/g, "1.25");
      const opts = {
        cwd: dir,
        encoding: "utf8" as const,
        timeout: 25_000,
        env: { ...process.env, PATH: [dir, process.env.PATH].join(delimiter) },
      };
      const res = win
        ? spawnSync(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")],
            opts,
          )
        : spawnSync("sh", ["-c", command], opts);
      expect(res.status, res.stderr).toBe(0);
      expect(JSON.parse(res.stdout)).toEqual(
        id === "dissolve" ? { args: "run render stills --at 1.25" } : { args: `run render stills --entry lab/clip.ts --lab clip=${clip.id}` },
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("find filters --min-rating, surfaces creator kit notes/ratings, and keeps sound exampleProps at 0 dB", async () => {
  expect(
    assetInfo({ kind: "sfx", id: "click", cat: "clicks", title: "Click", about: "", src: "mixkit", secs: 1, data: { file: "vault/sound/sfx/clicks/click.wav" } })
      ?.exampleProps,
  ).toEqual({ gain: 0 });
  const folder = mkdtempSync(join(tmpdir(), "find-kit-notes-"));
  try {
    const kit = openSoundKit(join(folder, "core.json"));
    const favs = favoriteLists(join(folder, "favs"));
    kit.setItem({ id: "whoosh-five", category: "whoosh", status: "core", rating: 5, note: "best whip for fast scene cuts" });
    kit.setItem({ id: "whoosh-three", category: "whoosh", status: "core", rating: 3, note: "soft transition swoosh" });
    kit.setItem({ id: "pop-inbox", category: "pop-ui", status: "inbox", note: "maybe use for sticker pop" });
    const given: Entry[] = [
      { ...e("whoosh-five", "Fast Whip Whoosh", "sharp air swipe", "sfx", "transitions"), secs: 0.4 },
      { ...e("whoosh-three", "Soft Air Whoosh", "gentle swipe", "sfx", "transitions"), secs: 0.6 },
      { ...e("pop-inbox", "Crisp UI Pop", "short pop", "sfx", "clicks"), secs: 0.2 },
    ];
    const noOpenFilm = async () => ({ hits: [], categories: [], notes: [] });
    const filtered = await run(["--min-rating", "4"], given, undefined, undefined, favs, noOpenFilm, kit);
    expect(filtered).toContain("whoosh-five");
    expect(filtered).toContain("5/5★");
    expect(filtered).toContain("note: best whip for fast scene cuts");
    expect(filtered).not.toContain("whoosh-three");
    expect(await run(["pop", "--kind", "sfx"], given, undefined, undefined, favs, noOpenFilm, kit)).toContain("note: maybe use for sticker pop");
    expect(await run(["--show", "whoosh-five"], given, undefined, undefined, favs, noOpenFilm, kit)).toContain("core kit: whoosh · 5/5★");
    expect(JSON.parse(await run(["whoosh", "--min-rating", "4", "--json"], given, undefined, undefined, favs, noOpenFilm, kit)).keyword.results[0]).toMatchObject({
      id: "whoosh-five",
      kitRating: 5,
      kitNote: "best whip for fast scene cuts",
    });
    await assert.rejects(run(["--min-rating", "6"], given, undefined, undefined, favs, noOpenFilm, kit), /0 to 5/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("find --kind mocap points real-film searches to real-asset shelf --type motion on hits and 0-hit queries", async () => {
  const pool: Entry[] = [
    {
      ...e("ual1/Crouch_Idle", "Crouch Idle", "crouching loop", "mocap", "crouch>crouch"),
      src: "ual1",
      secs: 2,
      data: { seq: ["crouch"], travel: [0, 0, 0], turn: 0, energy: 10 },
    },
  ];
  const hitOut = await run(["crouch", "--kind", "mocap"], pool);
  expect(hitOut).toContain("real-asset shelf crouch --type motion");

  const missOut = await run(["zzznomatch", "--kind", "mocap"], pool);
  expect(missOut).toContain("real-asset shelf zzznomatch --type motion");
});

test("find discovers the built-in default subtitle preset and --show prints exact text.json usage", async () => {
  const pool = presetEntries();
  const hits = keywordSearch(pool, "subtitle preset default").matches;
  expect(hits[0]).toMatchObject({ kind: "text-preset", id: "default" });

  const showOut = await run(["--show", "default", "--kind", "text-preset"], pool);
  expect(showOut).toContain('top-level: {"preset": "default", "items": [...]}');
  expect(showOut).toContain("bun run film text fromVoice");
  expect(showOut).not.toContain('"fx": "default"');
});

test.each([
  ["feet on desk", "beat/feet-on-desk-phone-call"],
  ["crossed arms", "beat/police-crossed-arms-head-shake"],
  ["desk slam", "beat/woman-crying-to-angry-desk-slam"],
  ["crying", "beat/woman-crying-to-angry-desk-slam"],
])("find matches acting beat for query %p (%p)", async (query, expectedId) => {
  const pool = actingBeatEntries();
  const hits = keywordSearch(pool, query).matches;
  expect(hits[0]?.id).toBe(expectedId);

  const out = await run([query], pool, noJev);
  expect(out).toContain(expectedId);
});

test("find --kind beat and --show beat/<id> expose all acting beats, Mixamo IDs, paired sets, and snippets", async () => {
  const pool = actingBeatEntries();
  expect(pool).toHaveLength(3);
  expect(allEntries().filter((entry) => entry.kind === "beat")).toHaveLength(3);

  const listed = await run(["--kind", "beat"], pool, noJev);
  expect(listed).toContain("beat/feet-on-desk-phone-call");
  expect(listed).toContain("beat/police-crossed-arms-head-shake");
  expect(listed).toContain("beat/woman-crying-to-angry-desk-slam");

  const shown = await run(["--show", "beat/feet-on-desk-phone-call"], pool, noJev);
  expect(shown).toContain("mixamo:c9ccab1b-b96c-11e4-a802-0aaa78deedf9");
  expect(shown).toContain("mixamo:c9c6500d-b96c-11e4-a802-0aaa78deedf9");
  expect(shown).toContain("bun run real-asset get mixamo:c9ccab1b-b96c-11e4-a802-0aaa78deedf9");
  expect(shown).toContain(
    "bun run real-asset get mixamo:c9c6500d-b96c-11e4-a802-0aaa78deedf9 --in-place",
  );
  expect(shown).toContain("Rocketbox: bun run real-cast rocketbox:Business_Male_02");
  expect(shown).toContain("paired set: film-props/sets/executive-office");
  expect(shown).toContain('import from "real-actor/beats"');
  expect(shown).toContain("createFeetOnDeskPhoneCall");

  const policeShown = await run(["--show", "beat/police-crossed-arms-head-shake"], pool, noJev);
  expect(policeShown).toContain("bun run real-asset get mixamo:c9c6d0d5-b96c-11e4-a802-0aaa78deedf9");
  expect(policeShown).toContain(
    "bun run real-asset get mixamo:c9c90fbc-b96c-11e4-a802-0aaa78deedf9 --in-place",
  );
  expect(policeShown).not.toContain(
    "mixamo:c9c6d0d5-b96c-11e4-a802-0aaa78deedf9 mixamo:c9c90fbc-b96c-11e4-a802-0aaa78deedf9",
  );
});

test("the gunfire builders are found by their everyday names, with the import to use", async () => {
  const pool = presetEntries();
  for (const [words, id] of [
    ["tracer", "tracers"],
    ["casing", "casings"],
    ["muzzle flash", "muzzle-flash"],
  ] as const) {
    expect(keywordSearch(pool, words).matches[0]?.id, words).toBe(id);
    expect(await run(["--show", id], pool, noJev), id).toContain("from 'film-stage/particles'");
  }
});

test("find advises a film by its template marker, not by the files in it", async () => {
  const film = mkdtempSync(join(tmpdir(), "find-film-"));
  const home = process.cwd();
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  const mark = (conf: Record<string, unknown>) =>
    writeFileSync(join(film, "package.json"), JSON.stringify({ "live-studio": conf }));
  const clip = e("ual2/Walk_Loop", "Walk Loop", "", "mocap", "stand");
  const block = {
    ...e("minecraft:stone", "Stone", "", "block"),
    data: { namespace: "minecraft", name: "stone" },
  };
  const face = faceEntries().find((x) => x.id.startsWith("face/"))!;
  const show = (x: Entry) => run(["--show", x.id], [x], noJev);
  try {
    process.chdir(film);
    mark({ template: "real-film" });
    const real = await show(clip);
    expect(real).not.toContain("steve.json");
    expect(real).not.toContain("lab/clip.ts");
    expect(real).toContain('clip: "Walk_Loop"');
    expect(real).toContain(`${join(LOCAL, "motion/ual2/UAL2_Standard.glb").replaceAll("\\", "/")} into`);
    const realBlock = await show(block);
    expect(realBlock).toContain("reads no placed.json");
    expect(realBlock).not.toContain("bun run asset");
    expect(realBlock).not.toContain("mc-assets");
    const realFace = await show(face);
    expect(realFace).toContain("setFace");
    expect(realFace).not.toMatch(/wear\.|face\.json/);
    const mob = { ...block, id: "minecraft:pig", title: "Pig", kind: "mob" };
    const item = { ...block, id: "minecraft:apple", title: "Apple", kind: "item" };
    expect(await show(mob)).toContain("real-actor/");
    const noCatalogue = await run(["walk", "--kind", "mocap"], [block], noJev).catch(String);
    expect(noCatalogue).toContain("no indexed clips");
    expect(noCatalogue).not.toContain("steve.json");
    const particle = particleEntries()[0]!;
    const biome = { ...e("biome/plains", "Plains", "", "biome"), data: {} };
    const cooked = { id: "minecraft:stick", type: "minecraft:crafting_shaped", width: 1, height: 1, cells: [], result: { id: "minecraft:stick", count: 4 } };
    const recipe = { ...e("recipe/minecraft:stick", "Stick", "", "recipe"), data: { recipe: cooked } };
    const pool = [block, mob, item, face, particle, biome, recipe];
    const nothing = (kind: string) => run(["zzqqxx", "--kind", kind], pool, noJev);
    for (const [kind, instead] of [
      ["mob", "real-actor/{lion"],
      ["item", "film-props/"],
      ["face", "setFace"],
      ["particle", "createParticleEmitter"],
      ["biome", "createSkyDome"],
      ["recipe", "film-props/"],
    ] as const) {
      const out = await nothing(kind);
      expect(out, kind).toContain(instead);
      expect(out, kind).not.toMatch(/mc-assets|mc-actor|mc:mobs/);
    }
    for (const x of [particle, biome, recipe]) expect(await show(x), x.kind).not.toContain("mc-assets/");
    const offered = await nothing("particle");
    for (const [builder, presets] of [
      ["createParticleEmitter", EMITTER_PRESETS],
      ["createParticleField", PARTICLE_PRESETS],
    ] as const) {
      const named = new RegExp(`${builder} \\(([^)]+)\\)`).exec(offered)![1]!.split(", ");
      for (const name of named) expect(Object.keys(presets), builder).toContain(name);
    }

    mark({});
    writeFileSync(join(film, "src/timeline/placed.json"), "[]");
    expect(await show(clip)).toContain("steve.json moves[]");
    const mcBlock = await show(block);
    expect(mcBlock).toContain("bun run asset use");
    expect(mcBlock).not.toContain("reads no placed.json");
    expect(await show(face)).toContain("wear.");
    for (const x of [mob, item, face, particle, recipe])
      expect(await show(x), x.id).not.toContain("Minecraft films only");
    expect(await show(recipe)).toContain("mc-assets/recipes");
    expect(await nothing("mob")).not.toContain("Minecraft films only");
    expect(await show(particle)).toContain("mc-assets/particles");

    process.chdir(tmpdir());
    for (const out of [await show(clip), await run(["walk", "--kind", "mocap"], [clip], noJev)]) {
      expect(out).toContain("perform(");
      expect(out.indexOf("perform(")).toBeLessThan(out.indexOf("steve.json"));
    }
    for (const x of [block, mob, item, face, particle, recipe]) {
      const out = await show(x);
      expect(out, x.id).toContain("Minecraft films only");
      expect(out, x.id).toMatch(/real-asset shelf|film-props|real-actor\/|createParticle/);
    }
    for (const kind of ["mob", "item", "face", "particle", "recipe"])
      expect(await nothing(kind), kind).toContain("Minecraft films only");
  } finally {
    process.chdir(home);
    rmSync(film, { recursive: true, force: true });
  }
});
