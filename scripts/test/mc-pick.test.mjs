import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, unzipSync, zipSync } from "fflate";

const REPO = resolve(import.meta.dir, "../..");
const PICK_MJS = join(REPO, "packages/mc-assets/pick.mjs");
const tmpRoots = [];
afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function makePickEnv() {
  const root = mkdtempSync(join(tmpdir(), "mc-pick-test-"));
  tmpRoots.push(root);
  const vault = join(root, "vault");
  const film = join(root, "film");
  mkdirSync(join(vault, "packs"), { recursive: true });
  mkdirSync(join(vault, "jar"), { recursive: true });
  mkdirSync(join(film, "pack"), { recursive: true });
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "package.json"), JSON.stringify({ name: "pick-demo" }));
  writeFileSync(
    join(vault, "jar/client_assets.zip"),
    zipSync({
      "assets/minecraft/blockstates/oak_leaves.json": strToU8('{"variants":{"":{"model":"minecraft:block/oak_leaves"}}}'),
      "assets/minecraft/models/block/cube_all.json": strToU8('{"elements":[]}'),
      "assets/minecraft/models/block/oak_leaves.json": strToU8('{"textures":{"all":"minecraft:block/oak_leaves"},"elements":[]}'),
      "assets/minecraft/textures/block/oak_leaves.png": new Uint8Array([9, 9]),
    }),
  );
  writeFileSync(
    join(vault, "packs/decor-mod.jar"),
    zipSync({
      "assets/decor/blockstates/oak_chair.json": strToU8('{"variants":{"":{"model":"decor:block/oak_chair"}}}'),
      "assets/decor/models/block/oak_chair.json": strToU8('{"textures":{"tex":"decor:block/chair"}}'),
      "assets/decor/textures/block/chair.png": new Uint8Array([1, 2, 3]),
      "assets/decor/textures/block/chair.png.mcmeta": strToU8('{"animation":{"frametime":2}}'),
      "assets/decor/items/rifle.json": strToU8('{"model":{"type":"minecraft:model","model":"decor:item/rifle"}}'),
      "assets/decor/models/item/rifle.json": strToU8('{"parent":"minecraft:item/generated","textures":{"layer0":"decor:item/rifle"}}'),
      "assets/decor/textures/item/rifle.png": new Uint8Array([4, 5, 6]),
    }),
  );
  return { root, vault, film };
}

test("pick.mjs honors MC_VAULT_ROOT, picks items + RP overrides + update/removePicks, and validates archive filenames", async () => {
  const { vault, film } = makePickEnv();
  const { updatePicks, removePicks } = await import(PICK_MJS);

  writeFileSync(
    join(film, "pack/picks.json"),
    JSON.stringify([{ jar: "decor-mod.txt", namespace: "decor", blocks: ["oak_chair"] }]),
  );
  expect(spawnSync("bun", [PICK_MJS], { cwd: film, env: { ...process.env, MC_VAULT_ROOT: vault }, encoding: "utf8" }).status).toBe(1);
  writeFileSync(join(film, "pack/picks.json"), "[]");

  updatePicks(film, {
    jar: "decor-mod.jar",
    namespace: "decor",
    blocks: ["oak_chair"],
    items: ["rifle"],
    vaultDir: join(vault, "packs"),
    vanillaJar: join(vault, "jar/client_assets.zip"),
  });
  const picked = unzipSync(readFileSync(join(film, "assets/public/picked.zip")));
  expect(picked["assets/decor/blockstates/oak_chair.json"]).toBeDefined();
  expect(picked["assets/decor/textures/block/chair.png.mcmeta"]).toBeDefined();
  expect(picked["assets/decor/textures/item/rifle.png"]).toBeDefined();

  const rem = removePicks(film, {
    namespace: "decor",
    blocks: ["oak_chair"],
    items: ["rifle"],
    vaultDir: join(vault, "packs"),
    vanillaJar: join(vault, "jar/client_assets.zip"),
  });
  expect(rem.removed).toEqual(["block:decor:oak_chair", "item:decor:rifle"]);
});

test.each(["minecraft", "decor"])(
  "direct picker keeps overridden textures used through vanilla models (%s)",
  (namespace) => {
    const { vault, film } = makePickEnv();
    writeFileSync(
      join(vault, "packs/paint.jar"),
      zipSync({
        [`assets/${namespace}/blockstates/oak_leaves.json`]: strToU8('{"variants":{"":{"model":"minecraft:block/oak_leaves","y":90}}}'),
        "assets/minecraft/textures/block/oak_leaves.png": new Uint8Array([4, 5]),
      }),
    );
    writeFileSync(join(film, "pack/picks.json"), JSON.stringify([{ jar: "paint.jar", namespace, blocks: ["oak_leaves"] }]));
    const r = spawnSync("bun", [PICK_MJS], { cwd: film, env: { ...process.env, MC_VAULT_ROOT: vault }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const files = unzipSync(readFileSync(join(film, "assets/public/picked.zip")));
    expect(files["assets/minecraft/textures/block/oak_leaves.png"]).toEqual(new Uint8Array([4, 5]));
  },
);

test("pickBlocks keeps existing ZIP and picks.json atomic when parent model or texture is missing", async () => {
  const { vault, film } = makePickEnv();
  const { updatePicks, pickBlocks } = await import(PICK_MJS);
  mkdirSync(join(film, "assets/public"), { recursive: true });
  writeFileSync(join(film, "assets/public/picked.zip"), "existing cache");
  writeFileSync(
    join(vault, "packs/broken-mod.jar"),
    zipSync({
      "assets/decor/blockstates/lamp.json": strToU8('{"variants":{"":{"model":"decor:block/lamp"}}}'),
      "assets/decor/models/block/lamp.json": strToU8('{"parent":"decor:block/missing"}'),
    }),
  );
  writeFileSync(join(film, "pack/picks.json"), JSON.stringify([{ jar: "broken-mod.jar", namespace: "decor", blocks: ["lamp"] }]));
  expect(() => pickBlocks({ cwd: film, vaultDir: join(vault, "packs"), vanillaJar: join(vault, "jar/client_assets.zip"), quiet: true })).toThrow(
    /model missing.*decor\/models\/block\/missing/,
  );
  expect(readFileSync(join(film, "assets/public/picked.zip"), "utf8")).toBe("existing cache");

  writeFileSync(join(film, "pack/picks.json"), "[]");
  writeFileSync(
    join(vault, "packs/broken-tex.jar"),
    zipSync({
      "assets/decor/blockstates/bad.json": strToU8('{"variants":{"":{"model":"decor:block/bad"}}}'),
      "assets/decor/models/block/bad.json": strToU8('{"textures":{"a":"decor:block/missing_tex"}}'),
    }),
  );
  expect(() =>
    updatePicks(film, {
      jar: "broken-tex.jar",
      namespace: "decor",
      blocks: ["bad"],
      vaultDir: join(vault, "packs"),
      vanillaJar: join(vault, "jar/client_assets.zip"),
      quiet: true,
    }),
  ).toThrow(/decor:block\/missing_tex missing/);
  expect(JSON.parse(readFileSync(join(film, "pack/picks.json"), "utf8"))).toEqual([]);
});

test("updatePicksBatch skips shadowed overrides and surfaces corrupt ZIP deflate errors", async () => {
  const { vault, film } = makePickEnv();
  const { updatePicksBatch } = await import(PICK_MJS);
  writeFileSync(
    join(vault, "packs/a-first.zip"),
    zipSync({
      "assets/minecraft/models/block/oak_leaves.json": strToU8('{"parent":"minecraft:block/cube_all","textures":{"all":"minecraft:block/oak_leaves"}}'),
      "assets/minecraft/textures/block/oak_leaves.png": new Uint8Array([1, 2, 3]),
    }),
  );
  writeFileSync(
    join(vault, "packs/b-shadowed.zip"),
    zipSync({ "assets/minecraft/models/block/oak_leaves.json": strToU8('{"parent":"missing:block/broken"}') }),
  );
  const res = updatePicksBatch(
    film,
    [
      { jar: "a-first.zip", namespace: "minecraft", blocks: ["oak_leaves"] },
      { jar: "b-shadowed.zip", namespace: "minecraft", blocks: ["oak_leaves"] },
    ],
    { vaultDir: join(vault, "packs"), vanillaJar: join(vault, "jar/client_assets.zip"), quiet: true },
  );
  expect(res.added).toContain("block:minecraft:oak_leaves");

  const rawZip = Buffer.from(
    zipSync(
      {
        "assets/decor/blockstates/corrupt_chair.json": strToU8(
          JSON.stringify({ variants: { "": { model: "decor:block/oak_chair_padding_000000000000000000000000000" } } }),
        ),
      },
      { level: 9 },
    ),
  );
  const off = 30 + rawZip.readUInt16LE(26) + rawZip.readUInt16LE(28);
  rawZip[off] = 0xff;
  rawZip[off + 1] = 0x00;
  writeFileSync(join(vault, "packs/corrupt-deflate.jar"), rawZip);
  expect(() =>
    updatePicksBatch(film, [{ jar: "corrupt-deflate.jar", namespace: "decor", blocks: ["corrupt_chair"] }], {
      vaultDir: join(vault, "packs"),
      vanillaJar: join(vault, "jar/client_assets.zip"),
      quiet: true,
    }),
  ).toThrow(/failed to extract assets\/decor\/blockstates\/corrupt_chair\.json/);
});
