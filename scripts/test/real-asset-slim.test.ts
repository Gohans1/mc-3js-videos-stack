import { afterEach, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import sharp from "sharp";
import { MC } from "./mc";

const DEMO_SKY = resolve(import.meta.dir, "../../templates/real-film/assets/public/demo/sky.hdr");
const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const folderBytes = (dir: string): number =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).reduce(
    (sum, e) => sum + (e.isFile() ? statSync(join(e.parentPath, e.name)).size : 0),
    0,
  );

const makeNoisyPng = async (size: number, seed: number) => {
  const raw = Buffer.alloc(size * size * 4);
  let s = seed;
  for (let i = 0; i < raw.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    raw[i] = s & 255;
    raw[i + 1] = (s >>> 8) & 255;
    raw[i + 2] = (s >>> 16) & 255;
    raw[i + 3] = 255;
  }
  return sharp(raw, { raw: { width: size, height: size, channels: 4 } })
    .png()
    .toBuffer();
};

test("get --slim on a Fab plant deletes the unused UE glTF and reclaims original PNGs", async () => {
  const ext = tempDir("ra-fab-slim-shelf-");
  const film = tempDir("ra-fab-slim-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");

  const uid = "33333333-3333-4333-8333-333333333333";
  const fabDir = join(ext, "real", "fab", uid);
  mkdirSync(join(fabDir, "standard"), { recursive: true });
  mkdirSync(join(fabDir, "Textures"), { recursive: true });

  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(uvs.buffer)]);
  writeFileSync(join(fabDir, "plant_tier_2.bin"), bin);
  writeFileSync(join(fabDir, "Textures/T_plant_2K_B-O.png"), await makeNoisyPng(256, 11));
  writeFileSync(join(fabDir, "Textures/T_plant_2K_B.png"), await makeNoisyPng(256, 29));

  const baseGltf = (binUri: string, imageUri: string) =>
    JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: "SM_Plant_Var1" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      textures: [{ source: 0 }],
      images: [{ uri: imageUri }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: "VEC3",
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 24 },
      ],
      buffers: [{ uri: binUri, byteLength: bin.length }],
    });

  writeFileSync(
    join(fabDir, "standard/plant_tier_2_nonUE.gltf"),
    baseGltf("../plant_tier_2.bin", "../Textures/T_plant_2K_B-O.png"),
  );
  writeFileSync(
    join(fabDir, "plant_tier_2.gltf"),
    baseGltf("plant_tier_2.bin", "Textures/T_plant_2K_B.png"),
  );
  const sharedUeDoc = JSON.parse(readFileSync(join(fabDir, "plant_tier_2.gltf"), "utf8"));
  sharedUeDoc.images.push({ uri: "Textures/T_plant_2K_B-O.png" });
  writeFileSync(join(fabDir, "plant_tier_2.gltf"), JSON.stringify(sharedUeDoc));

  writeFileSync(
    join(ext, "real", "catalog.json"),
    JSON.stringify({
      [`fab:${uid}`]: {
        id: `fab:${uid}`,
        name: "Test Fern",
        type: "model",
        res: "2k",
        categories: ["Plants"],
        tags: ["fern"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${uid}`,
        files: [
          `fab/${uid}/standard/plant_tier_2_nonUE.gltf`,
          `fab/${uid}/plant_tier_2.gltf`,
          `fab/${uid}/plant_tier_2.bin`,
          `fab/${uid}/Textures/T_plant_2K_B-O.png`,
          `fab/${uid}/Textures/T_plant_2K_B.png`,
        ],
        MB: 1,
      },
    }),
  );

  const res = Bun.spawnSync([MC, "real-asset", "get", `fab:${uid}`, "--slim", "--film", film, "--json"], {
    env: { ...process.env, MC_VAULT_EXTERNAL: ext },
  });
  expect(res.exitCode, res.stderr.toString()).toBe(0);
  const report = JSON.parse(res.stdout.toString());
  const outDir = join(film, "assets/public/models/test-fern");
  const diskFiles = readdirSync(outDir, { recursive: true, withFileTypes: true }).filter((e) =>
    e.isFile(),
  ).length;
  expect(report.files).toEqual([`assets/public/models/test-fern/ (${diskFiles} files)`]);
  expect(existsSync(join(outDir, "standard/plant_tier_2_nonUE.gltf"))).toBe(true);
  expect(existsSync(join(outDir, "plant_tier_2.gltf"))).toBe(false);
  expect(existsSync(join(outDir, "Textures/T_plant_2K_B-O.png"))).toBe(false);
  expect(existsSync(join(outDir, "Textures/T_plant_2K_B.png"))).toBe(false);
  expect(folderBytes(outDir)).toBeLessThan(folderBytes(fabDir));
});

test("get on a Fab texture records its real tile size in SOURCES.json", async () => {
  const ext = tempDir("ra-fab-tex-shelf-");
  const film = tempDir("ra-fab-tex-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");

  const uid = "44444444-4444-4444-8444-444444444444";
  const fabDir = join(ext, "real", "fab", uid);
  mkdirSync(fabDir, { recursive: true });
  writeFileSync(join(fabDir, "T_grass_2K_B.png"), await makeNoisyPng(8, 7));
  writeFileSync(join(fabDir, "grass.json"), JSON.stringify({ maps: [{ physicalSize: "2x2" }] }));
  writeFileSync(
    join(ext, "real", "catalog.json"),
    JSON.stringify({
      [`fab:${uid}`]: {
        id: `fab:${uid}`,
        name: "Wild Grass",
        type: "texture",
        res: "2k",
        categories: ["Surfaces"],
        tags: ["grass"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${uid}`,
        files: [`fab/${uid}/T_grass_2K_B.png`, `fab/${uid}/grass.json`],
        MB: 0.1,
      },
    }),
  );

  const res = Bun.spawnSync([MC, "real-asset", "get", `fab:${uid}`, "--film", film, "--json"], {
    env: { ...process.env, MC_VAULT_EXTERNAL: ext },
  });
  expect(res.exitCode, res.stderr.toString()).toBe(0);
  const sources = JSON.parse(
    readFileSync(join(film, "assets/public/textures/SOURCES.json"), "utf8"),
  );
  expect(sources["wild-grass"]?.size).toBe("2 x 2 m");
  const surface = JSON.parse(
    readFileSync(join(film, "assets/public/textures/wild-grass/surface.json"), "utf8"),
  );
  expect(surface.tile).toEqual([2, 2]);
});

test("real-asset facts backfills missing Fab texture tile size and decal/material categories offline", async () => {
  const ext = tempDir("ra-facts-fab-ext-");
  const local = tempDir("ra-facts-fab-local-");
  const decalUid = "c9c66d40-6b9d-4983-b8a0-ce9f55ad22f4";
  const surfaceUid = "459a98c9-6424-4a96-a625-1d915f153c8b";
  const decalDir = join(ext, "real", "fab", decalUid);
  const surfaceDir = join(ext, "real", "fab", surfaceUid);
  mkdirSync(join(decalDir, "Textures"), { recursive: true });
  mkdirSync(join(surfaceDir, "Textures"), { recursive: true });
  mkdirSync(join(local, "motion", "mixamo", "_tools"), { recursive: true });
  writeFileSync(join(local, "motion", "mixamo", "SOURCES.json"), "{}");
  writeFileSync(join(local, "motion", "mixamo", "_tools", "facts.json"), "{}");

  writeFileSync(
    join(decalDir, "shnnqwh.json"),
    JSON.stringify({ semanticTags: { asset_type: "decal" }, maps: [{ physicalSize: "0.5x0.5" }] }),
  );
  writeFileSync(join(decalDir, "Textures/T_shnnqwh_2K_B-O.png"), await makeNoisyPng(4, 1));
  writeFileSync(
    join(surfaceDir, "sfknaeoa.json"),
    JSON.stringify({ semanticTags: { asset_type: "surface" }, maps: [{ physicalSize: "2x2" }] }),
  );
  writeFileSync(join(surfaceDir, "Textures/T_sfknaeoa_2K_B.png"), await makeNoisyPng(4, 2));

  writeFileSync(
    join(ext, "real", "catalog.json"),
    JSON.stringify({
      [`fab:${decalUid}`]: {
        id: `fab:${decalUid}`,
        name: "Small Garbage Pile",
        type: "texture",
        res: "2k",
        categories: ["Debris"],
        tags: ["Garbage"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${decalUid}`,
        files: [`fab/${decalUid}/shnnqwh.json`, `fab/${decalUid}/Textures/T_shnnqwh_2K_B-O.png`],
        MB: 12.7,
      },
      [`fab:${surfaceUid}`]: {
        id: `fab:${surfaceUid}`,
        name: "Wild Grass",
        type: "texture",
        res: "2k",
        categories: ["Vegetation"],
        tags: ["Grass"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${surfaceUid}`,
        files: [
          `fab/${surfaceUid}/sfknaeoa.json`,
          `fab/${surfaceUid}/Textures/T_sfknaeoa_2K_B.png`,
        ],
        MB: 28.4,
      },
    }),
  );

  const env = {
    ...process.env,
    MC_VAULT_EXTERNAL: ext,
    MC_VAULT_ROOT: local,
    REAL_ASSET_MEANING: "off",
  };
  const runFacts = Bun.spawnSync([MC, "real-asset", "facts", "--json"], { env });
  expect(runFacts.exitCode, runFacts.stderr.toString()).toBe(0);

  const updated = JSON.parse(readFileSync(join(ext, "real", "catalog.json"), "utf8"));
  expect(updated[`fab:${decalUid}`].size).toBe("0.5 x 0.5 m");
  expect(updated[`fab:${decalUid}`].categories).toEqual(["Debris", "decal"]);
  expect(updated[`fab:${surfaceUid}`].size).toBe("2 x 2 m");
  expect(updated[`fab:${surfaceUid}`].categories).toEqual(["Vegetation", "material"]);

  const shelfRes = Bun.spawnSync(
    [MC, "real-asset", "shelf", "decal", "--type", "texture", "--source", "fab", "--json"],
    { env },
  );
  expect(shelfRes.exitCode, shelfRes.stderr.toString()).toBe(0);
  const rows = JSON.parse(shelfRes.stdout.toString());
  expect(rows).toHaveLength(1);
  expect(rows[0].name).toBe("Small Garbage Pile");
  expect(rows[0].size).toBe("0.5 x 0.5 m");
});

test("real-asset info sketchfab:<uid> falls back to shelf catalog offline when SKETCHFAB_API_TOKEN is unset", () => {
  const ext = tempDir("ra-info-sf-");
  const shelf = join(ext, "real");
  mkdirSync(shelf, { recursive: true });
  const uid = "7f9164e6018c4ec7a3585bbf6e6d70df";
  writeFileSync(
    join(shelf, "catalog.json"),
    JSON.stringify({
      [`sketchfab:${uid}`]: {
        id: `sketchfab:${uid}`,
        name: "Fire Hydrant",
        type: "model",
        categories: ["street"],
        tags: ["hydrant"],
        license: "CC Attribution",
        author: "Artist",
        url: `https://sketchfab.com/3d-models/${uid}`,
        files: [`sketchfab/${uid}.glb`],
        MB: 3.4,
      },
    }),
  );

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "SKETCHFAB_API_TOKEN") env[k] = v;
  }
  env.MC_VAULT_EXTERNAL = ext;

  const hit = Bun.spawnSync([MC, "real-asset", "info", `sketchfab:${uid}`, "--json"], { env });
  expect(hit.exitCode, hit.stderr.toString()).toBe(0);
  const info = JSON.parse(hit.stdout.toString());
  expect(info).toMatchObject({
    id: `sketchfab:${uid}`,
    name: "Fire Hydrant",
    type: "model",
    license: "CC Attribution",
    author: "Artist",
    allowed: true,
  });

  const miss = Bun.spawnSync([MC, "real-asset", "info", "sketchfab:00000000000000000000000000000000"], {
    env,
  });
  expect(miss.exitCode).toBe(2);
  expect(miss.stderr.toString()).toContain("SKETCHFAB_API_TOKEN");
});

test("real-asset get <hdri> and sun resolve keys[0].id from lights.json and fall back to KEY_ID", () => {
  const ext = tempDir("ra-sun-key-ext-");
  const film = tempDir("ra-sun-key-film-");
  mkdirSync(join(film, "src/timeline"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  writeFileSync(
    join(film, "src/timeline/lights.json"),
    JSON.stringify({ keys: [{ id: "field-sun", t: 0 }] }),
  );
  mkdirSync(join(ext, "real/polyhaven/hdri"), { recursive: true });
  copyFileSync(DEMO_SKY, join(ext, "real/polyhaven/hdri/demo_sky_4k.hdr"));
  writeFileSync(
    join(ext, "real/catalog.json"),
    JSON.stringify({
      "polyhaven:demo_sky": {
        id: "polyhaven:demo_sky",
        name: "Demo Sky",
        type: "hdri",
        res: "4k",
        categories: ["outdoor"],
        tags: ["sky"],
        license: "CC0 1.0",
        author: "Tester",
        url: "https://polyhaven.com/a/demo_sky",
        files: ["polyhaven/hdri/demo_sky_4k.hdr"],
        MB: 1,
      },
    }),
  );

  const env = { ...process.env, MC_VAULT_EXTERNAL: ext };
  const got = Bun.spawnSync([MC, "real-asset", "get", "polyhaven:demo_sky", "--film", film], { env });
  expect(got.exitCode, got.stderr.toString()).toBe(0);
  expect(got.stdout.toString()).toContain("bun run film lights.edit id=field-sun");

  const sunInFilm = Bun.spawnSync([MC, "real-asset", "sun", DEMO_SKY, "--film", film], { env });
  expect(sunInFilm.exitCode, sunInFilm.stderr.toString()).toBe(0);
  expect(sunInFilm.stdout.toString()).toContain("bun run film lights.edit id=field-sun");

  const bareDir = tempDir("ra-sun-key-bare-");
  const sunNoFilm = Bun.spawnSync([MC, "real-asset", "sun", DEMO_SKY], { cwd: bareDir, env });
  expect(sunNoFilm.exitCode, sunNoFilm.stderr.toString()).toBe(0);
  expect(sunNoFilm.stdout.toString()).toContain(
    "bun run film lights.edit id=<key id from bun run film lights.list>",
  );
});

test("real-asset get on a multi-piece Fab model recommends pickPart instead of getObjectByName", () => {
  const ext = tempDir("ra-fab-pick-ext-");
  const film = tempDir("ra-fab-pick-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");

  const uid = "55555555-5555-4555-8555-555555555555";
  const fabDir = join(ext, "real/fab", uid);
  mkdirSync(fabDir, { recursive: true });
  writeFileSync(
    join(fabDir, "kit_tier_2.gltf"),
    JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [
        { name: "SM_Kit_VarA", mesh: 0 },
        { name: "SM_Kit_VarB", mesh: 0 },
      ],
    }),
  );
  writeFileSync(
    join(ext, "real/catalog.json"),
    JSON.stringify({
      [`fab:${uid}`]: {
        id: `fab:${uid}`,
        name: "Test Kit",
        type: "model",
        res: "2k",
        categories: ["Props"],
        tags: ["kit"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${uid}`,
        files: [`fab/${uid}/kit_tier_2.gltf`],
        MB: 0.1,
      },
    }),
  );

  const got = Bun.spawnSync([MC, "real-asset", "get", `fab:${uid}`, "--film", film, "--json"], {
    env: { ...process.env, MC_VAULT_EXTERNAL: ext },
  });
  expect(got.exitCode, got.stderr.toString()).toBe(0);
  const report = JSON.parse(got.stdout.toString());
  expect(report.next).toContain('pickPart(pack, "SM_Kit_VarA")');
  expect(report.next).not.toContain("getObjectByName");
});

test("real-asset get resumes interrupted multi-file .part staging and wipes mismatched .source", () => {
  const ext = tempDir("ra-stage-ext-");
  const film = tempDir("ra-stage-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  mkdirSync(join(ext, "real/polyhaven/crate"), { recursive: true });
  writeFileSync(
    join(ext, "real/polyhaven/crate/crate_2k.gltf"),
    '{"asset":{"version":"2.0"},"buffers":[{"uri":"crate.bin","byteLength":4}]}',
  );
  writeFileSync(join(ext, "real/polyhaven/crate/crate.bin"), "1234");
  const url = "https://polyhaven.com/a/crate";
  const catalog = {
    "polyhaven:crate": {
      id: "polyhaven:crate",
      name: "Crate",
      type: "model",
      res: "2k",
      categories: ["props"],
      tags: ["crate"],
      license: "CC0 1.0",
      author: "Tester",
      url,
      MB: 0.1,
      files: ["polyhaven/crate/crate_2k.gltf", "polyhaven/crate/crate.bin"],
    },
  };
  writeFileSync(join(ext, "real/catalog.json"), JSON.stringify(catalog));

  const resumeStage = join(film, "assets/public/models/crate.part");
  mkdirSync(resumeStage, { recursive: true });
  writeFileSync(join(resumeStage, ".source"), url);
  writeFileSync(join(resumeStage, "crate.bin"), "KEEP");

  const staleStage = join(film, "assets/public/models/other.part");
  mkdirSync(staleStage, { recursive: true });
  writeFileSync(join(staleStage, ".source"), "https://polyhaven.com/a/different");
  writeFileSync(join(staleStage, "stale.bin"), "old");

  const env = { ...process.env, MC_VAULT_EXTERNAL: ext };
  const resumed = Bun.spawnSync([MC, "real-asset", "get", "polyhaven:crate", "--film", film, "--json"], {
    env,
  });
  expect(resumed.exitCode, resumed.stderr.toString()).toBe(0);
  expect(existsSync(resumeStage)).toBe(false);
  expect(existsSync(join(film, "assets/public/models/crate/.source"))).toBe(false);
  expect(existsSync(join(film, "assets/public/models/crate/crate_2k.gltf"))).toBe(true);
  expect(readFileSync(join(film, "assets/public/models/crate/crate.bin"), "utf8")).toBe("KEEP");

  const wiped = Bun.spawnSync(
    [MC, "real-asset", "get", "polyhaven:crate", "--as", "other", "--film", film, "--json"],
    { env },
  );
  expect(wiped.exitCode, wiped.stderr.toString()).toBe(0);
  expect(existsSync(staleStage)).toBe(false);
  expect(existsSync(join(film, "assets/public/models/other/stale.bin"))).toBe(false);
  expect(existsSync(join(film, "assets/public/models/other/crate_2k.gltf"))).toBe(true);
  const sources = JSON.parse(readFileSync(join(film, "assets/public/models/SOURCES.json"), "utf8"));
  expect(sources.crate?.url).toBe(url);
  expect(sources.other?.url).toBe(url);
});
