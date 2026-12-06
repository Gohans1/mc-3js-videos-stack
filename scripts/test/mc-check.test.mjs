import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { strToU8, zipSync } from "fflate";

const REPO = resolve(import.meta.dir, "../..");
const CHECK_MJS = join(REPO, "packages/live-studio/check.mjs");
const tmpRoots = [];
afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function makeCheckEnv({ withVault = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mc-check-test-"));
  tmpRoots.push(root);
  const vault = join(root, "vault");
  const film = join(root, "film");
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  mkdirSync(join(film, "pack"), { recursive: true });
  mkdirSync(join(film, "assets/public"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(film, "src/timeline/cam.json"), JSON.stringify([{ t: 0, p: [0, 1, 5], l: [0, 1, 0] }]));
  writeFileSync(
    join(film, "package.json"),
    JSON.stringify({ "live-studio": { camTimeline: "src/timeline/cam.json", keyFiles: { "src/timeline/placed.json": "placed" } } }),
  );
  if (withVault) {
    mkdirSync(join(vault, "packs"), { recursive: true });
    mkdirSync(join(vault, "jar"), { recursive: true });
    mkdirSync(join(vault, "mcasset/1.21.11/entity-models/minecraft"), { recursive: true });
    mkdirSync(join(vault, "mcasset/1.21.11/entity-models/animations/minecraft"), { recursive: true });
    writeFileSync(
      join(vault, "jar/client_assets.zip"),
      zipSync({
        "assets/minecraft/blockstates/barrel.json": strToU8('{"variants":{"facing=north":{"model":"minecraft:block/barrel"}}}'),
        "assets/minecraft/models/block/barrel.json": strToU8('{"elements":[]}'),
        "assets/minecraft/blockstates/stone.json": strToU8('{"variants":{"":{"model":"minecraft:block/stone"}}}'),
        "assets/minecraft/models/block/stone.json": strToU8('{"elements":[]}'),
      }),
    );
    writeFileSync(
      join(vault, "packs/decor-mod.jar"),
      zipSync({
        "assets/decor/blockstates/oak_chair.json": strToU8('{"variants":{"facing=north":{"model":"decor:block/oak_chair"}}}'),
        "assets/decor/models/block/oak_chair.json": strToU8('{"elements":[]}'),
        "assets/decor/items/rifle.json": strToU8('{"model":"decor:item/rifle"}'),
      }),
    );
    writeFileSync(join(vault, "mcasset/1.21.11/entity-models/minecraft/armadillo.json"), JSON.stringify({ id: "minecraft:armadillo", layers: [] }));
    writeFileSync(join(vault, "mcasset/1.21.11/entity-models/animations/minecraft/armadillo.json"), JSON.stringify({ animations: { walk: { length: 1.5, loop: true } } }));
  }
  return {
    vault,
    film,
    runCheck: () =>
      spawnSync("bun", [CHECK_MJS, "--json"], {
        cwd: film,
        env: { ...process.env, MC_VAULT_ROOT: vault },
        encoding: "utf8",
        timeout: 30000,
      }),
  };
}

test("check passes on empty placed/picks without vault and maintains contract-keys schema parity", async () => {
  const { film, runCheck } = makeCheckEnv({ withVault: false });
  writeFileSync(join(film, "src/timeline/placed.json"), "{}");
  writeFileSync(join(film, "pack/picks.json"), "[]");
  const r = runCheck();
  expect(r.status, r.stdout + r.stderr).toBe(0);
  expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, warnings: [] });

  const { PLACED_OBJECT_KEYS, PLACED_KEY_KEYS, PICK_KEYS } = await import("../../packages/live-studio/src/contract-keys.ts");
  const { PlacedObjectSchema, PlacedKeySchema, PickEntrySchema } = await import("../../packages/live-studio/src/contract.ts");
  expect(PLACED_OBJECT_KEYS).toEqual(Object.keys(PlacedObjectSchema.shape));
  expect(PLACED_KEY_KEYS).toEqual(Object.keys(PlacedKeySchema.shape));
  const pickShape = PickEntrySchema._def?.schema?.shape ?? PickEntrySchema.unwrap?.()?.shape ?? PickEntrySchema.shape;
  expect(PICK_KEYS).toEqual(Object.keys(pickShape));
});

test("check catches placed, gohans, picks, mob clip, corrupt pack, and non-array keys as errors", () => {
  const { vault, film, runCheck } = makeCheckEnv({ withVault: true });
  writeFileSync(join(vault, "packs/corrupt.jar"), "not-a-zip");
  writeFileSync(
    join(film, "src/timeline/placed.json"),
    JSON.stringify({
      bad_scale: { what: "block:gohans:no_such_block", keys: [{ t: 0, at: [0, 0, 0], scale: 0 }] },
      bad_van: { what: "block:minecraft:not_real", keys: [{ t: 0, at: [0, 0, 0] }] },
      bad_mob: { what: "mob:armadillo", clip: "fly", keys: [{ t: 0, at: [0, 0, 0] }] },
      broken_mob: { what: "mob:armadillo", keys: "not-an-array" },
      stone_str: { what: "block:minecraft:stone", properties: "bad_non_object", keys: [{ t: 0, at: [0, 0, 0] }] },
    }),
  );
  writeFileSync(
    join(film, "pack/picks.json"),
    JSON.stringify([
      { jar: "decor-mod.jar", namespace: "decor", blocks: ["missing_chair"] },
      { jar: "corrupt.jar", namespace: "decor", blocks: ["oak_chair"] },
    ]),
  );
  const r = runCheck();
  expect(r.status).toBe(1);
  const msg = JSON.parse(r.stdout).problems.map((p) => p.issue).join("\n");
  for (const expected of ["block:gohans:no_such_block", "block:minecraft:not_real", "fly", "broken_mob", "missing_chair", 'corrupt archive "corrupt.jar"']) {
    expect(msg).toContain(expected);
  }
});

test("check warns on key typos, unpicked blocks, invalid blockstate props, RP fallbacks, and stale picked.zip", () => {
  const { vault, film, runCheck } = makeCheckEnv({ withVault: true });
  writeFileSync(
    join(vault, "packs/rp-barrel.zip"),
    zipSync({ "assets/minecraft/models/block/barrel.json": strToU8('{"elements":[]}') }),
  );
  writeFileSync(
    join(film, "src/timeline/placed.json"),
    JSON.stringify({
      dillo: { what: "mob:armadillo", clip: "none", keys: [{ t: 0, at: [0, 0, 0], scle: 1 }] },
      barrel_bad_prop: { what: "block:minecraft:barrel", properties: { facing: "up" }, keys: [{ t: 0, at: [0, 0, 0] }] },
      chair_unpicked: { what: "block:decor:oak_chair", keys: [{ t: 0, at: [0, 0, 0] }] },
      stone_bad: { what: "block:minecraft:stone", properties: { facing: "north" }, keys: [{ t: 0, at: [0, 0, 0] }] },
    }),
  );
  const picksFile = join(film, "pack/picks.json");
  writeFileSync(picksFile, JSON.stringify([{ jar: "rp-barrel.zip", namespace: "minecraft", blocks: ["barrel"] }]));
  const future = new Date(Date.now() + 2000);
  utimesSync(picksFile, future, future);

  const r = runCheck();
  expect(r.status, r.stdout + r.stderr).toBe(0);
  const out = JSON.parse(r.stdout);
  const w = out.warnings.join("\n");
  expect(w).toContain('did you mean "scale"');
  expect(w).toContain("chair_unpicked");
  expect(w).toContain('"barrel_bad_prop": property facing="up"');
  expect(w).toContain('"stone_bad": property "facing" not in blockstate (known: none)');
  expect(w).not.toContain('stone_str": property "0"');
  expect(w).toContain("picked.zip");
});
