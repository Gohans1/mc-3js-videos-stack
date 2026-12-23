import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { kindFrom, readLedger, writeLedgerEntry } from "../real-asset/ledger";
import { installPack } from "../real-asset/pack";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("a model the source files under Animals is declared one; a character is not", () => {
  expect(kindFrom(["Animals & Pets"])).toEqual({ kind: "animal" });
  expect(kindFrom(["Animals"])).toEqual({ kind: "animal" });
  expect(kindFrom(["Characters & Creatures", "Furniture & Home"])).toEqual({});
});

test("downloading a model again keeps what the ledger declares about it", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"));
  dirs.push(dir);
  const url = "https://x.test/deer";
  writeLedgerEntry(dir, "deer.glb", { title: "Deer", url, kind: "animal" });
  writeLedgerEntry(dir, "deer.glb", { title: "Deer", url, origin: "edited" });
  writeLedgerEntry(dir, "deer.glb", { title: "Deer", url, kind: "prop" });

  expect(readLedger(dir)["deer.glb"]).toEqual({ title: "Deer", url, kind: "animal", origin: "edited" });
});

test("installing a pack writes the animal its manifest declares", async () => {
  const root = mkdtempSync(join(tmpdir(), "pack-"));
  dirs.push(root);
  const film = join(root, "film");
  mkdirSync(join(root, "ext/real/packs/zoo/models"), { recursive: true });
  mkdirSync(join(film, "src"), { recursive: true });
  mkdirSync(join(root, "packs"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(join(root, "ext/real/packs/zoo/models/deer.glb"), "glTF");
  const sourceMeta = { title: "Deer", author: "A", license: "CC0 1.0", kind: "animal", origin: "edited" };
  writeFileSync(
    join(root, "packs/zoo.json"),
    JSON.stringify({ name: "zoo", local: [{ relPath: "models/deer.glb", sourceMeta }] }),
  );

  await installPack("zoo", { film }, {
    packsDir: join(root, "packs"),
    externalDir: join(root, "ext"),
    getAsset: async () => {
      throw new Error("the pack lists no fetched asset");
    },
  });

  expect(readLedger(join(film, "assets/public/models"))["deer.glb"]).toEqual(sourceMeta);
});
