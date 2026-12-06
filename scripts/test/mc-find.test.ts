import { afterAll, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, unzipSync, zipSync } from "fflate";

import { favoriteLists } from "../../packages/live-studio/src/favorites.mjs";
import { allEntries, objectEntries, run as findRun } from "../find";

const ROOT = resolve(import.meta.dir, "../..");
const FIND_TS = join(ROOT, "scripts/find.ts");

const tmpRoots: string[] = [];
afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function mkTmp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpRoots.push(dir);
  return dir;
}

function makeFindEnv() {
  const root = mkTmp("mc-find-test-");
  const vault = join(root, "vault");
  const film = join(root, "film");
  mkdirSync(join(vault, "packs"), { recursive: true });
  mkdirSync(join(vault, "jar"), { recursive: true });
  mkdirSync(join(vault, "props/signs"), { recursive: true });
  mkdirSync(join(vault, "mcasset/1.21.11/entity-models/minecraft"), { recursive: true });
  mkdirSync(join(vault, "mcasset/1.21.11/entity-models/animations/minecraft"), { recursive: true });
  mkdirSync(join(film, "src/props"), { recursive: true });
  mkdirSync(join(film, "pack"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "package.json"), JSON.stringify({ name: "find-demo" }));
  writeFileSync(join(vault, "props/signs/neon_sign.ts"), "export function makeNeon() {}");
  writeFileSync(join(vault, "props/signs/neon_sign.glb"), new Uint8Array([103, 108, 84, 70]));
  writeFileSync(join(film, "src/props/cafe_table.ts"), "export function makeCafeTable() {}");

  writeFileSync(
    join(vault, "jar/client_assets.zip"),
    zipSync({
      "assets/minecraft/blockstates/barrel.json": strToU8(
        JSON.stringify({
          variants: {
            "facing=north,open=false": { model: "minecraft:block/barrel" },
            "facing=west,open=true": { model: "minecraft:block/barrel_open" },
          },
        }),
      ),
      "assets/minecraft/models/block/barrel.json": strToU8(JSON.stringify({ textures: { side: "minecraft:block/barrel_side" } })),
      "assets/minecraft/models/block/barrel_open.json": strToU8(JSON.stringify({ textures: { side: "minecraft:block/barrel_side" } })),
      "assets/minecraft/textures/block/barrel_side.png": new Uint8Array([1, 2]),
      "assets/minecraft/items/barrel.json": strToU8(JSON.stringify({ model: { type: "minecraft:model", model: "minecraft:item/barrel" } })),
      "assets/minecraft/models/item/barrel.json": strToU8(JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "minecraft:item/iron_sword" } })),
      "assets/minecraft/models/item/generated.json": strToU8(JSON.stringify({ parent: "builtin/generated" })),
      "assets/minecraft/items/iron_sword.json": strToU8(JSON.stringify({ model: { type: "minecraft:model", model: "minecraft:item/iron_sword" } })),
      "assets/minecraft/models/item/iron_sword.json": strToU8(JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "minecraft:item/iron_sword" } })),
      "assets/minecraft/textures/item/iron_sword.png": new Uint8Array([1]),
    }),
  );

  writeFileSync(
    join(vault, "packs/decor-mod.jar"),
    zipSync({
      "assets/decor/blockstates/oak_chair.json": strToU8(JSON.stringify({ variants: { "facing=north": { model: "decor:block/oak_chair" } } })),
      "assets/decor/blockstates/birch_chair.json": strToU8(JSON.stringify({ variants: { "facing=north": { model: "decor:block/birch_chair" } } })),
      "assets/decor/blockstates/custom_loader_tank.json": strToU8(JSON.stringify({ variants: { "": { model: "decor:block/custom_loader_tank" } } })),
      "assets/decor/models/block/oak_chair.json": strToU8(JSON.stringify({ textures: { a: "decor:block/chair" } })),
      "assets/decor/models/block/birch_chair.json": strToU8(JSON.stringify({ parent: "decor:block/oak_chair" })),
      "assets/decor/models/block/custom_loader_tank.json": strToU8(JSON.stringify({ loader: "forge:obj", model: "decor:models/block/tank.obj" })),
      "assets/decor/items/rifle.json": strToU8(JSON.stringify({ model: { type: "minecraft:model", model: "decor:item/rifle" } })),
      "assets/decor/models/item/rifle.json": strToU8(JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "decor:item/rifle" } })),
      "assets/decor/textures/block/chair.png": new Uint8Array([1]),
      "assets/decor/textures/item/rifle.png": new Uint8Array([1]),
    }),
  );

  writeFileSync(
    join(vault, "packs_index.json"),
    JSON.stringify({
      "decor-mod.jar": {
        title: "Decor Mod",
        slug: "decor-mod",
        type: "mod",
        license: { id: "MIT", name: "MIT License" },
      },
    }),
  );
  writeFileSync(join(vault, "mcasset/1.21.11/entity-models/minecraft/_list.json"), JSON.stringify({ files: ["armadillo.json"] }));
  writeFileSync(
    join(vault, "mcasset/1.21.11/entity-models/animations/minecraft/armadillo.json"),
    JSON.stringify({ animations: { walk: { length: 1.5, loop: true } } }),
  );

  const runCli = (args: string[], cwd = film) =>
    spawnSync("bun", [FIND_TS, ...(args.includes("--offline") ? args : ["--offline", ...args])], {
      cwd,
      env: { ...process.env, MC_VAULT_ROOT: vault },
      encoding: "utf8",
      timeout: 20000,
    });
  return { vault, film, runCli };
}

test("allEntries keeps object kinds separate while objectEntries loads block, item, mob, and props", async () => {
  const { vault, film } = makeFindEnv();
  expect(allEntries(true, ROOT).some((x) => ["block", "item", "mob", "prop"].includes(x.kind))).toBe(false);
  const objs = await objectEntries({ vaultRoot: vault, filmRoot: film });
  for (const [kind, id] of [
    ["block", "block:decor:oak_chair"],
    ["item", "item:decor:rifle"],
    ["mob", "mob:armadillo"],
    ["prop", "prop:global:signs/neon_sign"],
    ["prop", "prop:film:cafe_table"],
  ]) {
    expect(objs.some((x) => x.kind === kind && x.id === id)).toBe(true);
  }
});

test("find and pick trace variant models and texture-only overrides in resource packs and items", () => {
  const { vault, film, runCli } = makeFindEnv();
  writeFileSync(
    join(vault, "packs/painted-barrel.zip"),
    zipSync({ "assets/minecraft/models/block/barrel_open.json": strToU8('{"parent":"minecraft:block/barrel"}') }),
  );
  writeFileSync(
    join(vault, "packs/blue-barrel.zip"),
    zipSync({
      "Blue Barrel/pack.mcmeta": strToU8('{"pack":{"description":"Blue barrel"}}'),
      "Blue Barrel/assets/minecraft/textures/block/barrel_side.png": new Uint8Array([9, 8]),
      "Blue Barrel/assets/minecraft/textures/block/unrelated.png": new Uint8Array([4]),
    }),
  );
  writeFileSync(
    join(vault, "packs/blue-sword.zip"),
    zipSync({ "assets/minecraft/textures/item/iron_sword.png": new Uint8Array([9]) }),
  );

  for (const [target, source, asset] of [
    ["block:minecraft:barrel", "painted-barrel", "assets/minecraft/models/block/barrel_open.json"],
    ["block:minecraft:barrel", "blue-barrel", "assets/minecraft/textures/block/barrel_side.png"],
    ["item:minecraft:iron_sword", "blue-sword.zip", "assets/minecraft/textures/item/iron_sword.png"],
  ]) {
    const show = runCli(["--offline", "--show", target, "--source", source]);
    expect(show.status, show.stderr).toBe(0);
    expect(show.stdout).toContain(`--source ${source}`);
    writeFileSync(join(film, "pack/picks.json"), "[]");
    const pick = spawnSync("bun", [join(ROOT, "scripts/asset.mjs"), "pick", target, "--source", source], {
      cwd: film,
      env: { ...process.env, MC_VAULT_ROOT: vault },
      encoding: "utf8",
      timeout: 20000,
    });
    expect(pick.status, pick.stderr).toBe(0);
    const files = unzipSync(readFileSync(join(film, "assets/public/picked.zip")));
    expect(files[asset]).toBeDefined();
    expect(files["assets/minecraft/textures/block/unrelated.png"]).toBeUndefined();
  }
});

test("find filters --kind block/3d, --variants, --broken, --edition, --license, and --show details", () => {
  const { film, runCli } = makeFindEnv();
  const chairs = runCli(["chair", "--kind", "block"]);
  expect(chairs.status).toBe(0);
  expect(chairs.stdout).toContain("+1 variant");
  expect(runCli(["chair", "--kind", "block", "--variants"]).stdout).toContain("birch_chair");
  expect(runCli(["tank", "--kind", "block"]).stdout).toContain("--broken");
  expect(runCli(["tank", "--kind", "block", "--broken"]).stdout).toContain("custom_loader_tank");
  expect(runCli(["--kind", "block", "--edition", "vanilla"]).stdout).not.toContain("oak_chair");
  expect(runCli(["--kind", "block", "--license", "mit"]).stdout).not.toContain("barrel");
  expect(runCli(["--show", "mob:armadillo"]).stdout).toContain("walk (1.5s loop)");
  writeFileSync(join(film, "src/props/crate_mesh.glb"), new Uint8Array([103, 108, 84, 70]));
  expect(runCli(["--show", "prop:film:crate_mesh"]).stdout).toContain("via GLTFLoader");
});

test("find handles --star, mixed --show, duplicate sources, and invalid flag errors", async () => {
  const { vault, film } = makeFindEnv();
  const prevVault = process.env.MC_VAULT_ROOT;
  const favs = favoriteLists(join(film, "favorites"));
  process.env.MC_VAULT_ROOT = vault;
  try {
    const mixed = await findRun(["--show", "dissolve,mob:armadillo"], undefined, undefined, undefined, favs);
    expect(mixed).toContain("transition/dissolve");
    expect(mixed).toContain("mob:armadillo");

    await assert.rejects(findRun(["--show", "barrel"], undefined, undefined, undefined, favs), /matches 2 entries/s);
    await assert.rejects(findRun(["--kind"], undefined, undefined, undefined, favs), /3D objects/);

    await findRun(["--star", "mob:armadillo,block:decor:oak_chair", "--fav", "props"], undefined, undefined, undefined, favs);
    const favOnly = await findRun(["--fav", "props"], undefined, undefined, undefined, favs);
    expect(favOnly).toContain("mob:armadillo");
    expect(favOnly).toContain("block:decor:oak_chair");

    const dupVault = mkTmp("mc-find-dup-");
    mkdirSync(join(dupVault, "packs"), { recursive: true });
    mkdirSync(join(dupVault, "jar"), { recursive: true });
    writeFileSync(join(dupVault, "jar/client_assets.zip"), zipSync({}));
    for (const [pack, extra] of [["pack-a.zip", "birch_wall"], ["pack-b.zip", "spruce_wall"]]) {
      writeFileSync(
        join(dupVault, "packs", pack),
        zipSync({
          "assets/custom/blockstates/oak_wall.json": strToU8('{"variants":{"":{"model":"custom:block/oak_wall"}}}'),
          "assets/custom/models/block/oak_wall.json": strToU8('{"elements":[]}'),
          [`assets/custom/blockstates/${extra}.json`]: strToU8(`{"variants":{"":{"model":"custom:block/${extra}"}}}`),
          [`assets/custom/models/block/${extra}.json`]: strToU8('{"elements":[]}'),
        }),
      );
    }
    process.env.MC_VAULT_ROOT = dupVault;
    const dupShown = await findRun(["--show", "block:custom:oak_wall"], undefined, undefined, undefined, favs);
    expect(dupShown).toContain("2 sources share the id block:custom:oak_wall");
  } finally {
    if (prevVault === undefined) delete process.env.MC_VAULT_ROOT;
    else process.env.MC_VAULT_ROOT = prevVault;
  }
});
