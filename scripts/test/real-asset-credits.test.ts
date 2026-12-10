import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkLedgerSlot,
  fabShelfFilesIfSatisfied,
  liveFilmLicenses,
  writeLedgerEntry,
} from "../real-asset/ledger";

const CLI = join(import.meta.dir, "../real-asset.ts");
let film: string;
let vaultRoot: string | undefined;
afterEach(() => {
  rmSync(film, { recursive: true, force: true });
  if (vaultRoot) {
    rmSync(vaultRoot, { recursive: true, force: true });
    vaultRoot = undefined;
  }
});

const cc0 = (title: string) => ({
  title,
  author: "Someone",
  url: `https://polyhaven.com/a/${title}`,
  license: "CC0 1.0",
});

test("credits --used credits only the assets the film's code loads", () => {
  film = mkdtempSync(join(tmpdir(), "credits-"));
  mkdirSync(join(film, "src"));
  mkdirSync(join(film, "assets/public/demo"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "src/world.ts"), `await loadModel("demo/barrel.glb", "Barrel");`);
  writeFileSync(join(film, "assets/public/demo/barrel.glb"), "glb");
  writeFileSync(join(film, "assets/public/demo/sky.hdr"), "hdr");
  writeFileSync(
    join(film, "assets/public/demo/SOURCES.json"),
    JSON.stringify({ "barrel.glb": cc0("Barrel"), "sky.hdr": cc0("Unused Sky") }),
  );
  const run = Bun.spawnSync(["bun", CLI, "credits", "--used", "--film", film]);
  const out = run.stdout.toString();
  expect(run.exitCode).toBe(0);
  expect(out).toContain('"Barrel"');
  expect(out).not.toContain("Unused Sky");
});

test("credits lists the assets whose licence demands attribution first, apart from the rest", () => {
  film = mkdtempSync(join(tmpdir(), "credits-"));
  mkdirSync(join(film, "src"));
  mkdirSync(join(film, "assets/public/demo"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "assets/public/demo/barrel.glb"), "glb");
  writeFileSync(join(film, "assets/public/demo/bin.glb"), "glb");
  writeFileSync(
    join(film, "assets/public/demo/SOURCES.json"),
    JSON.stringify({
      "barrel.glb": cc0("Barrel"),
      "bin.glb": { ...cc0("Dumpster"), license: "Creative Commons Attribution" },
    }),
  );

  const out = Bun.spawnSync(["bun", CLI, "credits", "--film", film]).stdout.toString();

  const must = out.indexOf("must be credited");
  const rest = out.indexOf("no attribution clause");
  expect(must).toBeGreaterThanOrEqual(0);
  expect(out.indexOf('"Dumpster"')).toBeGreaterThan(must);
  expect(out.indexOf('"Dumpster"')).toBeLessThan(rest);
  expect(out.indexOf('"Barrel"')).toBeGreaterThan(rest);

  const rows = JSON.parse(
    Bun.spawnSync(["bun", CLI, "credits", "--json", "--film", film]).stdout.toString(),
  );
  expect(
    rows.map((row: { title: string; mustCredit: boolean }) => [row.title, row.mustCredit]),
  ).toEqual([
    ["Barrel", false],
    ["Dumpster", true],
  ]);
});

test("credits --used reads Freesound 'by' author and resolves vault sounds from audio.json", () => {
  film = mkdtempSync(join(tmpdir(), "credits-"));
  vaultRoot = mkdtempSync(join(tmpdir(), "credits-vault-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  mkdirSync(join(vaultRoot, "sound"), { recursive: true });

  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "sound/sfx/bees-swarming.wav"), "wav");
  writeFileSync(
    join(film, "sound/sfx/SOURCES.json"),
    JSON.stringify({
      "bees-swarming": {
        id: 421726,
        title: "Bees swarming",
        by: "Frederik_Sunne",
        url: "https://freesound.org/s/421726/",
        license: "CC0 1.0",
      },
    }),
  );
  writeFileSync(
    join(vaultRoot, "sound/SOURCES.json"),
    JSON.stringify({
      "bgm-beauty-flow": {
        title: "Beauty Flow — Kevin MacLeod",
        license: "CC BY 4.0",
        url: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900008",
        source: "incompetech",
      },
      "mixkit-1787": {
        title: "Summer night crickets",
        license: "Mixkit Sound Effects Free License",
        url: "https://mixkit.co/free-sound-effects/crickets/",
        source: "mixkit",
      },
      "unused-vault-sound": {
        title: "Unused Vault Sound",
        license: "CC BY 4.0",
        url: "https://example.com/unused",
        source: "example",
      },
      "bees-swarming": {
        title: "Vault Duplicate Should Not Override Film",
        license: "CC0 1.0",
        url: "https://example.com/dup",
        source: "vault",
      },
    }),
  );
  writeFileSync(
    join(film, "src/timeline/audio.json"),
    JSON.stringify({
      narration: "narration",
      beds: [{ name: "bgm-beauty-flow", from: 0, to: 10 }],
      sfx: [
        { name: "narration", at: 0, dialogue: true },
        { name: "bees-swarming", at: 1 },
        { name: "mixkit-1787", at: 2 },
        { name: "mixkit-1787", at: 4 },
      ],
    }),
  );

  const run = Bun.spawnSync(["bun", CLI, "credits", "--used", "--film", film], {
    env: { ...process.env, MC_VAULT_ROOT: vaultRoot },
  });
  const out = run.stdout.toString();
  expect(run.exitCode).toBe(0);
  expect(out).toContain('"Bees swarming" by Frederik_Sunne (https://freesound.org/s/421726/)');
  expect(out).not.toContain("by unknown");
  expect(out).not.toContain("Vault Duplicate Should Not Override Film");
  expect(out).not.toContain("Unused Vault Sound");
  expect(out).toContain('"Summer night crickets" by mixkit');

  const must = out.indexOf("must be credited");
  const rest = out.indexOf("no attribution clause");
  expect(must).toBeGreaterThanOrEqual(0);
  expect(out.indexOf('"Beauty Flow — Kevin MacLeod"')).toBeGreaterThan(must);
  expect(out.indexOf('"Beauty Flow — Kevin MacLeod"')).toBeLessThan(rest);

  const jsonRun = Bun.spawnSync(["bun", CLI, "credits", "--used", "--json", "--film", film], {
    env: { ...process.env, MC_VAULT_ROOT: vaultRoot },
  });
  const rows = JSON.parse(jsonRun.stdout.toString());
  expect(rows.map((r: { title: string }) => r.title)).toEqual([
    "Bees swarming",
    "Beauty Flow — Kevin MacLeod",
    "Summer night crickets",
  ]);
});

test("credits --used does not leak prefix-colliding asset folders", () => {
  film = mkdtempSync(join(tmpdir(), "credits-"));
  mkdirSync(join(film, "src"));
  mkdirSync(join(film, "assets/public/models/lady-fern-slim"), { recursive: true });
  mkdirSync(join(film, "assets/public/textures/wood_floor"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(
    join(film, "src/world.ts"),
    [
      `await loadModel("models/lady-fern-slim/standard/wdvlditia_tier_2_nonUE.gltf", "Lady Fern");`,
      `await loadSurface("textures/wood_floor/");`,
    ].join("\n"),
  );
  writeFileSync(
    join(film, "assets/public/models/SOURCES.json"),
    JSON.stringify({
      "lady-fern": { ...cc0("Lady Fern Original"), license: "CC BY 4.0" },
      "lady-fern-slim": cc0("Lady Fern Slim"),
    }),
  );
  writeFileSync(
    join(film, "assets/public/textures/SOURCES.json"),
    JSON.stringify({
      wood: { ...cc0("Wood Prefix"), license: "CC BY 4.0" },
      wood_floor: cc0("Wood Floor"),
    }),
  );

  const run = Bun.spawnSync(["bun", CLI, "credits", "--used", "--json", "--film", film]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  const rows = JSON.parse(run.stdout.toString());
  expect(rows.map((r: { title: string }) => r.title)).toEqual(["Lady Fern Slim", "Wood Floor"]);
});

test("credits --used matches sound entries via audio.json instead of code identifier substrings", () => {
  film = mkdtempSync(join(tmpdir(), "credits-"));
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  writeFileSync(
    join(film, "src/scene.ts"),
    `type Shot = { hits?: { t: number }[] }; export const hit = 1;`,
  );
  writeFileSync(join(film, "sound/sfx/hit-heavy.wav"), "wav");
  writeFileSync(join(film, "sound/sfx/bell.wav"), "wav");
  writeFileSync(
    join(film, "sound/sfx/SOURCES.json"),
    JSON.stringify({
      hit: { ...cc0("Unused Hit"), license: "CC BY 4.0" },
      "hit-heavy": cc0("Heavy Hit"),
      "bell.wav": cc0("Brass Bell"),
    }),
  );
  writeFileSync(
    join(film, "src/timeline/audio.json"),
    JSON.stringify({
      narration: "narration",
      beds: [],
      sfx: [
        { name: "hit-heavy", at: 1 },
        { name: "bell", at: 2 },
      ],
    }),
  );

  const run = Bun.spawnSync(["bun", CLI, "credits", "--used", "--json", "--film", film]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  const rows = JSON.parse(run.stdout.toString());
  expect(rows.map((r: { title: string }) => r.title)).toEqual(["Heavy Hit", "Brass Bell"]);
});

test("credits and liveFilmLicenses skip missing-on-disk ledger entries; checkLedgerSlot writes nothing before download", () => {
  film = mkdtempSync(join(tmpdir(), "credits-ghost-"));
  mkdirSync(join(film, "src"));
  mkdirSync(join(film, "assets/public/models"), { recursive: true });
  mkdirSync(join(film, "sound/sfx"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "assets/public/models/real.glb"), "glb");
  writeFileSync(join(film, "sound/sfx/real-sfx.wav"), "wav");
  writeFileSync(
    join(film, "assets/public/models/SOURCES.json"),
    JSON.stringify({
      "real.glb": { ...cc0("Real Prop"), license: "CC BY 4.0" },
      "ghost.glb": { ...cc0("Ghost Prop"), license: "Fab Standard License" },
    }),
  );
  writeFileSync(
    join(film, "sound/sfx/SOURCES.json"),
    JSON.stringify({
      "real-sfx": cc0("Real SFX"),
      "ghost-sfx": cc0("Ghost SFX"),
    }),
  );

  expect(liveFilmLicenses(film)).toEqual(["CC BY 4.0"]);
  const run = Bun.spawnSync(["bun", CLI, "credits", "--json", "--film", film]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  const rows = JSON.parse(run.stdout.toString());
  expect(rows.map((r: { title: string }) => r.title)).toEqual(["Real Prop", "Real SFX"]);

  const targetDir = join(film, "assets/public/fresh");
  checkLedgerSlot(targetDir, "barrel.glb", "fresh/barrel.glb", "https://polyhaven.com/a/Barrel_01");
  expect(existsSync(join(targetDir, "SOURCES.json"))).toBe(false);
  writeLedgerEntry(targetDir, "barrel.glb", cc0("Barrel_01"));
  expect(existsSync(join(targetDir, "SOURCES.json"))).toBe(true);
});

test("fabShelfFilesIfSatisfied protects higher-res shelf entries from lower-res overwrites", () => {
  vaultRoot = mkdtempSync(join(tmpdir(), "fab-shelf-res-"));
  mkdirSync(join(vaultRoot, "fab/uid1"), { recursive: true });
  writeFileSync(join(vaultRoot, "fab/uid1/scan.gltf"), "{}");

  expect(
    fabShelfFilesIfSatisfied({ res: "2k", files: ["fab/uid1/scan.gltf"] }, "1k", vaultRoot),
  ).toEqual(["fab/uid1/scan.gltf"]);
  expect(
    fabShelfFilesIfSatisfied({ res: "1k", files: ["fab/uid1/scan.gltf"] }, "2k", vaultRoot),
  ).toBeUndefined();
});
