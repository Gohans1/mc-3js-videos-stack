import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { zipSync } from "fflate";

export const CLI = join(import.meta.dir, "../../real-asset.ts");
export const DEMO_SKY = resolve(import.meta.dir, "../../../templates/real-film/assets/public/demo/sky.hdr");
export const DEMO_ROCKS = resolve(
  import.meta.dir,
  "../../../templates/real-film/assets/public/demo/rocks.glb",
);
export const FAB_UID = "22222222-2222-4222-8222-222222222222";

export const dirs: string[] = [];
export const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
export const removeDirs = () => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
};

export const runCli = (args: string[], env: Record<string, string | undefined> = {}, cwd?: string) => {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) merged[k] = v;
  }
  return Bun.spawnSync(["bun", CLI, ...args], { env: merged, ...(cwd ? { cwd } : {}) });
};

export const makeFilm = () => {
  const film = tempDir("ra-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  return film;
};

export const setupOfflineShelf = () => {
  const ext = tempDir("ra-offline-");
  const shelf = join(ext, "real");

  mkdirSync(join(shelf, "polyhaven/tex"), { recursive: true });
  writeFileSync(join(shelf, "polyhaven/tex/fake_leather_02_coll1_2k.jpg"), "c1");
  writeFileSync(join(shelf, "polyhaven/tex/fake_leather_02_coll2_2k.jpg"), "c2");
  writeFileSync(join(shelf, "polyhaven/tex/fake_leather_02_nor_gl_2k.jpg"), "n");
  writeFileSync(join(shelf, "polyhaven/tex/fake_leather_02_rough_2k.jpg"), "r");
  writeFileSync(join(shelf, "polyhaven/tex/fake_leather_02_ao_2k.jpg"), "a");

  mkdirSync(join(shelf, "polyhaven/model"), { recursive: true });
  writeFileSync(
    join(shelf, "polyhaven/model/crate_2k.gltf"),
    JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri: "crate.bin", byteLength: 4 }],
      images: [{ uri: "textures/crate_diff_2k.jpg" }],
    }),
  );
  writeFileSync(join(shelf, "polyhaven/model/crate.bin"), "1234");
  writeFileSync(join(shelf, "polyhaven/model/crate_diff_2k.jpg"), "img");

  mkdirSync(join(shelf, "polyhaven/hdri"), { recursive: true });
  copyFileSync(DEMO_SKY, join(shelf, "polyhaven/hdri/demo_sky_4k.hdr"));

  mkdirSync(join(shelf, "ambientcg"), { recursive: true });
  writeFileSync(
    join(shelf, "ambientcg/ManholeCover003_2K-JPG.zip"),
    zipSync({
      "ManholeCover003_2K-JPG_Color.jpg": new Uint8Array([1, 2, 3]),
      "ManholeCover003_2K-JPG_NormalGL.jpg": new Uint8Array([4, 5]),
      "ManholeCover003_2K-JPG_Opacity.jpg": new Uint8Array([6, 7]),
    }),
  );
  writeFileSync(
    join(shelf, "ambientcg/Foliage001_2K-JPG.zip"),
    zipSync({
      "Foliage001_2K-JPG_Color.jpg": new Uint8Array([1, 2, 3]),
      "Foliage001_2K-JPG_NormalGL.jpg": new Uint8Array([4, 5]),
      "Foliage001_2K-JPG_Opacity.jpg": new Uint8Array([6, 7]),
    }),
  );

  mkdirSync(join(shelf, "sketchfab"), { recursive: true });
  copyFileSync(DEMO_ROCKS, join(shelf, "sketchfab/abc123.glb"));

  mkdirSync(join(shelf, "fab", FAB_UID, "Textures"), { recursive: true });
  writeFileSync(
    join(shelf, "fab", FAB_UID, "grass.json"),
    JSON.stringify({ maps: [{ physicalSize: "2x2" }] }),
  );
  writeFileSync(join(shelf, "fab", FAB_UID, "Textures/T_g_2K_B.png"), "b");
  writeFileSync(join(shelf, "fab", FAB_UID, "Textures/T_g_2K_N.png"), "n");
  writeFileSync(join(shelf, "fab", FAB_UID, "Textures/T_g_2K_ORM.png"), "orm");

  writeFileSync(
    join(shelf, "catalog.json"),
    JSON.stringify({
      "polyhaven:fake_leather_02": {
        id: "polyhaven:fake_leather_02",
        name: "Leather Red 02",
        type: "texture",
        res: "2k",
        categories: ["fabric"],
        tags: ["leather"],
        size: "0.60 x 0.60 m (width x height)",
        license: "CC0 1.0",
        author: "Rob Tuytel",
        url: "https://polyhaven.com/a/fake_leather_02",
        files: [
          "polyhaven/tex/fake_leather_02_coll1_2k.jpg",
          "polyhaven/tex/fake_leather_02_coll2_2k.jpg",
          "polyhaven/tex/fake_leather_02_nor_gl_2k.jpg",
          "polyhaven/tex/fake_leather_02_rough_2k.jpg",
          "polyhaven/tex/fake_leather_02_ao_2k.jpg",
        ],
        MB: 1,
      },
      "polyhaven:crate": {
        id: "polyhaven:crate",
        name: "Wooden Crate",
        type: "model",
        res: "2k",
        categories: ["props"],
        tags: ["crate"],
        size: "1.00 x 1.00 x 1.00 m (width x depth x height)",
        polycount: 500,
        license: "CC0 1.0",
        author: "Tester",
        url: "https://polyhaven.com/a/crate",
        files: [
          "polyhaven/model/crate_2k.gltf",
          "polyhaven/model/crate.bin",
          "polyhaven/model/crate_diff_2k.jpg",
        ],
        MB: 1,
      },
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
        MB: 2,
      },
      "ambientcg:ManholeCover003": {
        id: "ambientcg:ManholeCover003",
        name: "Manhole Cover 003",
        type: "texture",
        res: "2k",
        categories: ["decal"],
        tags: ["manhole"],
        size: "0.80 x 0.80 m",
        license: "CC0 1.0",
        author: "ambientCG",
        url: "https://ambientcg.com/a/ManholeCover003",
        files: ["ambientcg/ManholeCover003_2K-JPG.zip"],
        MB: 1,
      },
      "ambientcg:Foliage001": {
        id: "ambientcg:Foliage001",
        name: "Foliage 001",
        type: "texture",
        res: "2k",
        categories: ["atlas"],
        tags: ["foliage"],
        size: "1.00 x 1.00 m",
        license: "CC0 1.0",
        author: "ambientCG",
        url: "https://ambientcg.com/a/Foliage001",
        files: ["ambientcg/Foliage001_2K-JPG.zip"],
        MB: 1,
      },
      "sketchfab:abc123": {
        id: "sketchfab:abc123",
        name: "Rock Pack",
        type: "model",
        categories: ["Nature"],
        tags: ["rock"],
        polycount: 1000,
        license: "Creative Commons Attribution",
        author: "Artist",
        url: "https://sketchfab.com/3d-models/rock-pack-abc123",
        files: ["sketchfab/abc123.glb"],
        MB: 1,
      },
      [`fab:${FAB_UID}`]: {
        id: `fab:${FAB_UID}`,
        name: "Wild Grass",
        type: "texture",
        res: "2k",
        categories: ["Vegetation"],
        tags: ["grass"],
        license: "Fab Standard License (Personal tier)",
        author: "Quixel Megascans",
        url: `https://www.fab.com/listings/${FAB_UID}`,
        files: [
          `fab/${FAB_UID}/grass.json`,
          `fab/${FAB_UID}/Textures/T_g_2K_B.png`,
          `fab/${FAB_UID}/Textures/T_g_2K_N.png`,
          `fab/${FAB_UID}/Textures/T_g_2K_ORM.png`,
        ],
        MB: 1,
      },
    }),
  );

  return { film: makeFilm(), env: { MC_VAULT_EXTERNAL: ext, SKETCHFAB_API_TOKEN: "" } };
};
