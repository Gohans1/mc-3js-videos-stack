import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { strToU8, zipSync } from "fflate";

import {
  foldObjectVariants,
  loadMcAssetsCatalog,
  loadWarmMcCache,
  readZipCatalog,
  readZipMembers,
} from "../../packages/mc-assets/src/catalog.ts";

const tmpRoots: string[] = [];
afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

function mkTmp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpRoots.push(dir);
  return dir;
}

function makePackFixture() {
  const root = mkTmp("mc-catalog-");
  const vaultRoot = join(root, "vault");
  const gohansDir = join(root, "gohans");
  mkdirSync(join(vaultRoot, "packs"), { recursive: true });
  mkdirSync(join(vaultRoot, "jar"), { recursive: true });
  mkdirSync(join(vaultRoot, "mcasset/1.21.11/entity-models/minecraft/boat"), { recursive: true });
  mkdirSync(join(vaultRoot, "mcasset/1.21.11/entity-models/animations/minecraft"), { recursive: true });
  mkdirSync(join(gohansDir, "blockstates"), { recursive: true });
  mkdirSync(join(gohansDir, "models/block"), { recursive: true });

  writeFileSync(join(gohansDir, "blockstates/desk_lamp.json"), JSON.stringify({ variants: { "": { model: "gohans:block/desk_lamp" } } }));
  writeFileSync(join(gohansDir, "models/block/desk_lamp.json"), JSON.stringify({ parent: "minecraft:block/cube_all", textures: { all: "minecraft:block/iron_block" } }));

  writeFileSync(
    join(vaultRoot, "jar/client_assets.zip"),
    zipSync({
      "assets/minecraft/blockstates/barrel.json": strToU8(
        JSON.stringify({
          variants: {
            "facing=north,open=false": { model: "minecraft:block/barrel" },
            "facing=west,open=true": { model: "minecraft:block/barrel_open" },
          },
        }),
      ),
      "assets/minecraft/blockstates/barrier.json": strToU8(JSON.stringify({ variants: { "": { model: "minecraft:block/barrier" } } })),
      "assets/minecraft/blockstates/oak_leaves.json": strToU8(JSON.stringify({ variants: { "": { model: "minecraft:block/oak_leaves" } } })),
      "assets/minecraft/models/block/oak_leaves.json": strToU8(JSON.stringify({ parent: "minecraft:block/cube_all", textures: { all: "minecraft:block/barrel_side" } })),
      "assets/minecraft/models/block/barrel.json": strToU8(JSON.stringify({ parent: "minecraft:block/cube_bottom_top", textures: { side: "minecraft:block/barrel_side" } })),
      "assets/minecraft/models/block/barrel_open.json": strToU8(JSON.stringify({ parent: "minecraft:block/cube_bottom_top", textures: { side: "minecraft:block/barrel_side" } })),
      "assets/minecraft/models/block/cube_bottom_top.json": strToU8(JSON.stringify({ elements: [] })),
      "assets/minecraft/models/block/cube_all.json": strToU8(JSON.stringify({ elements: [] })),
      "assets/minecraft/models/block/barrier.json": strToU8(JSON.stringify({ textures: {} })),
      "assets/minecraft/models/item/generated.json": strToU8(JSON.stringify({ parent: "builtin/generated" })),
      "assets/minecraft/items/diamond_sword.json": strToU8(JSON.stringify({ model: { type: "minecraft:model", model: "minecraft:item/diamond_sword" } })),
      "assets/minecraft/models/item/diamond_sword.json": strToU8(JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "minecraft:item/diamond_sword" } })),
      "assets/minecraft/textures/block/barrel_side.png": new Uint8Array([1, 2]),
      "assets/minecraft/textures/block/iron_block.png": new Uint8Array([1, 2]),
      "assets/minecraft/textures/item/diamond_sword.png": new Uint8Array([1, 2]),
    }),
  );

  writeFileSync(
    join(vaultRoot, "packs/decor-mod.jar"),
    zipSync({
      "assets/decor/blockstates/oak_chair.json": strToU8(JSON.stringify({ variants: { "facing=north": { model: "decor:block/oak_chair" } } })),
      "assets/decor/blockstates/broken_missing_tex.json": strToU8(JSON.stringify({ variants: { "": { model: "decor:block/broken_missing_tex" } } })),
      "assets/decor/blockstates/custom_loader_tank.json": strToU8(JSON.stringify({ variants: { "": { model: "decor:block/custom_loader_tank" } } })),
      "assets/decor/models/block/oak_chair.json": strToU8(JSON.stringify({ textures: { a: "decor:block/chair" } })),
      "assets/decor/models/block/broken_missing_tex.json": strToU8(JSON.stringify({ textures: { a: "decor:block/does_not_exist" } })),
      "assets/decor/models/block/custom_loader_tank.json": strToU8(JSON.stringify({ loader: "forge:obj", model: "decor:models/block/tank.obj" })),
      "assets/decor/items/rifle.json": strToU8(JSON.stringify({ model: { type: "minecraft:model", model: "decor:item/rifle" } })),
      "assets/decor/models/item/rifle.json": strToU8(JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "decor:item/rifle" } })),
      "assets/decor/textures/block/chair.png": new Uint8Array([1, 2]),
      "assets/decor/textures/item/rifle.png": new Uint8Array([1, 2]),
    }),
  );

  writeFileSync(
    join(vaultRoot, "packs/better-leaves.zip"),
    zipSync({
      "assets/minecraft/models/block/oak_leaves.json": strToU8(JSON.stringify({ parent: "betterleaves:block/leaves_base", textures: { all: "minecraft:block/barrel_side" } })),
      "assets/betterleaves/models/block/leaves_base.json": strToU8(JSON.stringify({ elements: [] })),
    }),
  );

  writeFileSync(
    join(vaultRoot, "packs_index.json"),
    JSON.stringify({
      "decor-mod.jar": { title: "Decor Mod", slug: "decor-mod", type: "mod", license: { id: "MIT" } },
      "better-leaves.zip": { title: "Better Leaves", slug: "better-leaves", type: "resourcepack", license: { id: "Apache-2.0" } },
    }),
  );
  writeFileSync(join(vaultRoot, "mcasset/1.21.11/entity-models/minecraft/_list.json"), JSON.stringify({ files: ["armadillo.json", "boat.json"], directories: ["boat"] }));
  writeFileSync(join(vaultRoot, "mcasset/1.21.11/entity-models/minecraft/boat.json"), JSON.stringify({ layers: { water_patch: { render: "water_mask" } } }));
  writeFileSync(join(vaultRoot, "mcasset/1.21.11/entity-models/minecraft/boat/_list.json"), JSON.stringify({ files: ["oak.json"] }));
  writeFileSync(
    join(vaultRoot, "mcasset/1.21.11/entity-models/animations/minecraft/armadillo.json"),
    JSON.stringify({ animations: { walk: { length: 1.5, loop: true } } }),
  );
  return { vaultRoot, gohansDir };
}

function makeSyntheticZip64(
  entries: Array<{ name: string; method: number; comp: Uint8Array; uncompSize: number }>,
): Uint8Array {
  const parts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(45, 4);
    lh.writeUInt16LE(e.method, 8);
    lh.writeUInt32LE(e.comp.length, 18);
    lh.writeUInt32LE(e.uncompSize, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    parts.push(lh, nameBuf, Buffer.from(e.comp));

    const extra = Buffer.alloc(28);
    extra.writeUInt16LE(0x0001, 0);
    extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(e.uncompSize), 4);
    extra.writeBigUInt64LE(BigInt(e.comp.length), 12);
    extra.writeBigUInt64LE(BigInt(offset), 20);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(45, 4);
    cd.writeUInt16LE(45, 6);
    cd.writeUInt16LE(e.method, 10);
    cd.writeUInt32LE(0xffffffff, 20);
    cd.writeUInt32LE(0xffffffff, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(extra.length, 30);
    cd.writeUInt32LE(0xffffffff, 42);
    cdParts.push(cd, nameBuf, extra);
    offset += lh.length + nameBuf.length + e.comp.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const z64EocdOffset = offset + cdBuf.length;
  const z64Eocd = Buffer.alloc(56);
  z64Eocd.writeUInt32LE(0x06064b50, 0);
  z64Eocd.writeBigUInt64LE(44n, 4);
  z64Eocd.writeUInt16LE(45, 12);
  z64Eocd.writeUInt16LE(45, 14);
  z64Eocd.writeBigUInt64LE(BigInt(entries.length), 24);
  z64Eocd.writeBigUInt64LE(BigInt(entries.length), 32);
  z64Eocd.writeBigUInt64LE(BigInt(cdBuf.length), 40);
  z64Eocd.writeBigUInt64LE(BigInt(offset), 48);
  const z64Loc = Buffer.alloc(20);
  z64Loc.writeUInt32LE(0x07064b50, 0);
  z64Loc.writeBigUInt64LE(BigInt(z64EocdOffset), 8);
  z64Loc.writeUInt32LE(1, 16);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12);
  eocd.writeUInt32LE(0xffffffff, 16);
  return new Uint8Array(Buffer.concat([...parts, cdBuf, z64Eocd, z64Loc, eocd]));
}

test("selective ZIP reader handles bit-3 flags, ZIP64 EOCD64, and reports corrupt deflate/unsupported methods via onError", () => {
  const raw = zipSync({
    "assets/test/a.json": [strToU8('{"ok":true}'), { level: 6 }],
    "assets/test/b.json": [strToU8('{"stored":1}'), { level: 0 }],
  });
  const patched = Buffer.from(raw);
  patched.writeUInt16LE(patched.readUInt16LE(6) | 0x08, 6);
  patched.writeUInt32LE(0, 18);
  patched.writeUInt32LE(0, 22);
  const bit3 = readZipMembers(patched, readZipCatalog(patched), ["assets/test/a.json", "assets/test/b.json"]);
  expect(JSON.parse(Buffer.from(bit3.get("assets/test/a.json")!).toString("utf8"))).toEqual({ ok: true });
  expect(JSON.parse(Buffer.from(bit3.get("assets/test/b.json")!).toString("utf8"))).toEqual({ stored: 1 });

  const goodPayload = strToU8('{"lazy":true}');
  const corruptDeflate = new Uint8Array([0xff, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  const zip64 = makeSyntheticZip64([
    { name: "ok.json", method: 0, comp: goodPayload, uncompSize: goodPayload.length },
    { name: "bad-deflate.json", method: 8, comp: corruptDeflate, uncompSize: 32 },
    { name: "unsupported.json", method: 99, comp: new Uint8Array([1, 2, 3, 4]), uncompSize: 4 },
  ]);
  const cd64 = readZipCatalog(zip64);
  expect(cd64.get("ok.json")?.zip64).toBe(true);
  const errors: Array<{ name: string; message: string }> = [];
  const got64 = readZipMembers(zip64, cd64, ["ok.json", "bad-deflate.json", "unsupported.json"], {
    onError: (name, err) => errors.push({ name, message: err.message }),
  });
  expect(got64.has("ok.json")).toBe(true);
  expect(errors.map((e) => e.name).sort()).toEqual(["bad-deflate.json", "unsupported.json"]);
  expect(errors.find((e) => e.name === "unsupported.json")?.message).toContain("99");
});

test("mc catalog indexes packs, warm cache invalidation, corrupt pack warning, corrupt entry reasons, and variant folding", () => {
  const { vaultRoot, gohansDir } = makePackFixture();
  expect(loadWarmMcCache(vaultRoot)).toBeNull();

  const cat = loadMcAssetsCatalog({ vaultRoot, gohansPackDir: gohansDir });
  expect(cat.items.find((x) => x.id === "block:gohans:desk_lamp")?.renderable).toBe(true);
  expect(cat.items.find((x) => x.id === "block:minecraft:barrel")?.props).toEqual({ facing: ["north", "west"], open: ["false", "true"] });
  expect(cat.items.some((x) => x.id === "block:minecraft:barrier")).toBe(false);
  expect(cat.items.find((x) => x.id === "block:decor:broken_missing_tex")?.brokenReason).toContain("decor:block/does_not_exist");
  expect(cat.items.find((x) => x.id === "block:decor:custom_loader_tank")?.brokenReason).toContain("forge:obj");
  expect(cat.items.some((x) => x.id === "mob:boat/oak")).toBe(true);
  expect(cat.items.find((x) => x.id === "mob:boat")?.renderable).toBe(false);
  expect(loadWarmMcCache(vaultRoot)?.packs["decor-mod.jar"]?.entries.length).toBeGreaterThan(0);

  const now = new Date(Date.now() + 5000);
  utimesSync(join(vaultRoot, "packs/better-leaves.zip"), now, now);
  expect(loadMcAssetsCatalog({ vaultRoot, gohansPackDir: gohansDir }).stats.reindexedPacks).toEqual(["better-leaves.zip"]);

  const idxPath = join(vaultRoot, "packs_index.json");
  const idx = JSON.parse(readFileSync(idxPath, "utf8"));
  idx["decor-mod.jar"].title = "Decor Mod Updated";
  idx["decor-mod.jar"].type = "resourcepack";
  writeFileSync(idxPath, JSON.stringify(idx));
  const cat2 = loadMcAssetsCatalog({ vaultRoot, gohansPackDir: gohansDir });
  expect(cat2.items.find((x) => x.id === "block:decor:oak_chair")?.packTitle).toBe("Decor Mod Updated");
  expect(cat2.stats.reindexedPacks).toContain("decor-mod.jar");

  writeFileSync(join(vaultRoot, "packs/corrupt.jar"), "not-a-valid-zip");
  const corruptDeflate = new Uint8Array([0xff, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  writeFileSync(
    join(vaultRoot, "packs/corrupt-entries.jar"),
    makeSyntheticZip64([{ name: "assets/corrupt/blockstates/bad_bs.json", method: 8, comp: corruptDeflate, uncompSize: 32 }]),
  );
  const origWrite = process.stderr.write.bind(process.stderr);
  const captured: string[] = [];
  process.stderr.write = ((c: string | Uint8Array) => (captured.push(String(c)), true)) as typeof process.stderr.write;
  try {
    const cat3 = loadMcAssetsCatalog({ vaultRoot, gohansPackDir: gohansDir, quiet: false });
    expect(captured.join("")).toContain('Warning: skipping corrupt pack "corrupt.jar"');
    expect(cat3.items.find((x) => x.id === "block:corrupt:bad_bs")?.brokenReason).toContain("corrupt ZIP entry");
  } finally {
    process.stderr.write = origWrite;
  }

  const folded = foldObjectVariants([
    { kind: "block", id: "block:decor:birch_chair", source: "decor-mod", pack: "decor-mod.jar", group: "decor", title: "birch chair" },
    { kind: "block", id: "block:decor:oak_chair", source: "decor-mod", pack: "decor-mod.jar", group: "decor", title: "oak chair" },
    { kind: "block", id: "block:other:oak_chair", source: "other-mod", pack: "other-mod.jar", group: "other", title: "oak chair" },
  ] as any[]);
  expect(folded).toHaveLength(2);
  expect(folded.find((x) => x.pack === "decor-mod.jar")?.variants?.length).toBe(2);
});
