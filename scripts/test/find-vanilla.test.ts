import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { PARTICLE_EVENTS, PARTICLE_TYPES } from "../../packages/mc-assets/src/particles";
import { allEntries, run } from "../find";

test("find lists all implemented particles and events and shows usable examples", async () => {
  const entries = allEntries().filter((entry) => entry.kind === "particle");
  expect(
    entries
      .filter((entry) => entry.cat === "spawn")
      .map((entry) => entry.id)
      .sort(),
  ).toEqual(PARTICLE_TYPES.map((type) => `particle/${type}`).sort());
  expect(entries.filter((entry) => entry.cat === "event")).toHaveLength(
    Object.keys(PARTICLE_EVENTS).length,
  );
  const search = await run(["block break", "--kind", "particle/event", "--offline"], entries);
  expect(search).toContain("particle/event/block-break");
  const show = await run(
    ["--show", "particle/item,particle/event/block-break", "--offline"],
    entries,
  );
  expect(show).toContain(
    'fx.add("item", 1, [0.5, 1, 0.5], [0.05, 0.1, 0], { sprite: "item/apple" })',
  );
  expect(show).toContain('fx.blockBreak(1, "minecraft:stone", [0, 0, 0])');
  expect(show.indexOf("fx.blockBreak(")).toBeLessThan(show.lastIndexOf("await fx.ready()"));
  const miss = await run(["nonexistentparticle", "--kind", "particle", "--offline"], entries);
  expect(miss).toContain("fx.emitter");
  expect(miss).not.toContain("packages/minecraft");
});

test("find discovers biome IDs and renders correct weather and sky details from the local archive", () => {
  const vault = mkdtempSync(join(tmpdir(), "find-vanilla-"));
  try {
    mkdirSync(join(vault, "jar"));
    const data = {
      "worldgen/biome/frozen_grove.json": { temperature: -0.4, downfall: 0.8 },
      "worldgen/biome/ember_field.json": {
        has_precipitation: false,
        effects: { grass_color: "#ca9840" },
      },
      "tags/worldgen/biome/is_nether.json": { values: ["minecraft:ember_field"] },
      "dimension_type/overworld.json": {
        attributes: { "minecraft:visual/sky_color": "#89afea" },
      },
      "dimension_type/the_nether.json": { has_ceiling: true, has_skylight: false, skybox: "none" },
    };
    const archive = Object.fromEntries(
      Object.entries(data).map(([name, json]) => [
        `data/minecraft/${name}`,
        strToU8(JSON.stringify(json)),
      ]),
    );
    writeFileSync(join(vault, "jar/client_assets.zip"), zipSync(archive));
    const find = (...args: string[]) => {
      const result = Bun.spawnSync(
        [process.execPath, resolve(import.meta.dir, "../find.ts"), ...args, "--offline"],
        { env: { ...process.env, MC_VAULT_ROOT: vault }, timeout: 10000 },
      );
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      return result.stdout.toString();
    };
    const snowy = find("snow", "--kind", "biome");
    expect(snowy).toContain("biome/frozen_grove");
    expect(snowy).not.toContain("biome/ember_field");
    const shown = find("--show", "biome/frozen_grove,biome/ember_field");
    expect(shown).toContain(
      'const biome = await biomeEnvironment(sources, "minecraft:frozen_grove")',
    );
    expect(shown).toContain("sky: #89afea");
    expect(shown).toContain("The Nether");
    expect(shown).toContain("grass: #ca9840");
    const miss = find("nonexistentbiome", "--kind", "biome");
    expect(miss).toContain("mc-assets/environment");
    expect(miss).not.toContain("packages/minecraft");
  } finally {
    rmSync(vault, { recursive: true, force: true });
  }
});

test("find indexes local recipes, shows scene usage and keeps starred recipes discoverable", async () => {
  const vault = mkdtempSync(join(tmpdir(), "find-recipes-"));
  const previousVault = process.env.MC_VAULT_ROOT;
  process.env.MC_VAULT_ROOT = vault;
  try {
    mkdirSync(join(vault, "jar"));
    writeFileSync(
      join(vault, "jar/client_assets.zip"),
      zipSync({
        "data/minecraft/recipe/iron_ingot_from_smelting_raw_iron.json": strToU8(
          JSON.stringify({
            type: "minecraft:smelting",
            ingredient: "minecraft:raw_iron",
            result: { id: "minecraft:iron_ingot" },
            cookingtime: 200,
            experience: 0.7,
          }),
        ),
      }),
    );
    const find = (...args: string[]) => {
      const result = Bun.spawnSync(
        [process.execPath, resolve(import.meta.dir, "../find.ts"), ...args, "--offline"],
        { env: { ...process.env, MC_VAULT_ROOT: vault }, timeout: 10000 },
      );
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      return result.stdout.toString();
    };
    expect(find("iron ingot", "--kind", "recipe/smelting")).toContain(
      "recipe/iron_ingot_from_smelting_raw_iron",
    );
    const shown = find("--show", "recipe/iron_ingot_from_smelting_raw_iron", "--kind", "recipe");
    expect(shown).toContain("minecraft:raw_iron");
    expect(shown).toContain("200 ticks");
    expect(shown).toContain(
      'createRecipeInsert(sources, "minecraft:iron_ingot_from_smelting_raw_iron"',
    );

    const favorites = favoriteLists(join(vault, "favorites"));
    const findInFavorites = (...args: string[]) =>
      run([...args, "--fav", "cooking"], undefined, undefined, undefined, favorites);
    const id = "recipe/iron_ingot_from_smelting_raw_iron";
    expect(await findInFavorites("--star", id)).toContain("starred");
    expect(await findInFavorites("--offline")).toContain(id);
    expect(await findInFavorites("raw iron", "--offline")).toContain(id);
    expect(await findInFavorites("--unstar", id)).toContain("unstarred");
    expect(await findInFavorites("--offline")).not.toContain(id);
  } finally {
    if (previousVault === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = previousVault;
    rmSync(vault, { recursive: true, force: true });
  }
});
