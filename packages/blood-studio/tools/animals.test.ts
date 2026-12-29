import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { collectAnimals } from "./animals";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "animals-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

const ledger = (entries: object) => JSON.stringify(entries);
const found = async (root: string) => {
  const { records, problems } = await collectAnimals(root);
  return { records, problems, at: records.map((r) => `${r.path}: ${r.title}`).sort() };
};

test("an animal declared beside the thing itself lands in the node of its origin", async () => {
  const root = repo({
    "films/a/assets/public/models/SOURCES.json": ledger({
      "deer.glb": { title: "Deer", url: "https://x.test/deer", license: "CC0", kind: "animal" },
      "moose.glb": { title: "Moose", url: "https://x.test/moose", kind: "animal", origin: "edited" },
      "rock.glb": { title: "Rock", url: "https://x.test/rock" },
    }),
    "films/a/assets/public/models/deer.glb": "",
    "films/a/assets/public/models/moose.glb": "",
    "films/a/assets/public/models/rock.glb": "",
    "films/a/src/otter.ts": 'export const ANIMALS = { buildOtter: "River otter" };\nexport function buildOtter() {}\n',
    "packages/p/src/table.ts": `export const TABLE = [{ id: "heron-model", kind: "animal", origin: "edited", title: "Heron", path: "/models/heron.glb" }] as const;\n`,
  });

  expect((await found(root)).at).toEqual([
    "Animals/Edited from source: Heron",
    "Animals/Edited from source: Moose",
    "Animals/From source: Deer",
    "Animals/Home-made: River otter",
  ]);

  rmSync(join(root, "films/a/src/otter.ts"));
  rmSync(join(root, "films/a/assets/public/models/deer.glb"));
  expect((await found(root)).at).toEqual([
    "Animals/Edited from source: Heron",
    "Animals/Edited from source: Moose",
  ]);
});

test("one model used by two films is one animal naming both, declared once", async () => {
  const url = "https://x.test/dog";
  const root = repo({
    "films/a/assets/public/models/SOURCES.json": ledger({ "dog.glb": { title: "Dog", url } }),
    "films/a/assets/public/models/dog.glb": "",
    "films/b/assets/public/models/SOURCES.json": ledger({ "dog.glb": { title: "Dog", url, kind: "animal" } }),
    "films/b/assets/public/models/dog.glb": "",
  });

  const { records, problems } = await found(root);

  expect(records.map((r) => [r.uid, r.films])).toEqual([[`animal:${url}`, ["a", "b"]]]);
  expect(problems).toEqual([]);
});

test("an undeclared model or factory that looks like an animal is reported with what to add", async () => {
  const root = repo({
    "films/a/assets/public/models/SOURCES.json": ledger({
      "cougar.glb": { title: "Cougar", url: "https://x.test/cougar" },
      "horse_statue_01": { title: "Horse Statue 01", url: "https://x.test/statue" },
      "rubber_duck_toy": { title: "Rubber Duck Toy", url: "https://x.test/toy" },
      "fish-knife.glb": { title: "Fish knife", url: "https://x.test/knife", kind: "prop" },
      "tupolev-sb.glb": { title: "Tupolev SB (ANT40)", url: "https://x.test/bomber" },
    }),
    "films/a/assets/public/models/cougar.glb": "",
    "films/a/assets/public/models/horse_statue_01/model.gltf": "",
    "films/a/assets/public/models/rubber_duck_toy/model.gltf": "",
    "films/a/assets/public/models/fish-knife.glb": "",
    "films/a/assets/public/models/tupolev-sb.glb": "",
    "films/a/assets/public/models/loose-goat.glb": "",
    "films/a/src/zoo.ts":
      "export function createSheepFlock() {}\nexport function createCrocodileFall() {}\n" +
      "export const ANIMALS = { buildCat: null };\nexport function buildCat() {}\n",
  });

  const { records, problems } = await found(root);

  expect(records).toEqual([]);
  expect(problems.map((p) => p.message).sort()).toEqual([
    'cougar.glb looks like an animal: add "kind": "animal" (and "origin": "edited" if reshaped) to its entry, or "kind": "prop"',
    'createSheepFlock looks like an animal: add `export const ANIMALS = { createSheepFlock: "<Title>" }` to its file, or null instead of a title',
    'loose-goat.glb looks like an animal and no SOURCES.json beside it records it: add an entry with "kind": "animal"',
  ]);
});

test("a ledger copy of a model that a code table already declares is not reported again", async () => {
  const root = repo({
    "films/a/assets/public/models/SOURCES.json": ledger({
      "goat.glb": { title: "Goat", url: "https://sketchfab.com/3d-models/2c724cd1629641389f58eaffce7e8a37" },
    }),
    "films/a/assets/public/models/goat.glb": "",
    "packages/p/src/goat.ts": `export const GOAT = [{ id: "goat-model", kind: "animal", origin: "edited", title: "Goat", path: "/models/goat.glb", source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37" }] as const;\n`,
  });

  const { records, problems } = await found(root);

  expect(records.map((r) => [r.uid, r.films])).toEqual([["animal:goat-model", ["a"]]]);
  expect(problems).toEqual([]);
});

test("a model that real-actor dresses is listed as each dressed animal, with the films whose code casts it", async () => {
  const root = repo({
    "films/a/assets/public/models/SOURCES.json": ledger({
      "lion.glb": { title: "Lion", url: "https://sketchfab.com/3d-models/2c724cd1629641389f58eaffce7e8a37" },
    }),
    "films/a/assets/public/models/lion.glb": "",
    "films/a/src/cast.ts": 'export const lion = castLion("Lion");\n',
    "films/b/src/cast.ts": 'export const rival = castLion("Rival lion", { seed: 31 });\n',
    "packages/p/src/lion.ts": `export const LION = [{ id: "lion-model", kind: "animal", origin: "edited", title: "Lion", path: "/models/lion.glb", source: "Sketchfab 2c724cd1629641389f58eaffce7e8a37" }] as const;\n`,
  });

  const { records } = await found(root);

  expect(records.map((r) => [r.title, r.films, r.preview.loader])).toEqual([
    ["Lion, golden mane", ["a"], "actor"],
    ["Lion, dark mane", ["b"], "actor"],
  ]);
});
