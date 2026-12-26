import { afterEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { exportPack, installPack, listPacks } from "../real-asset/pack";

const CLI = join(import.meta.dir, "../real-asset.ts");
const DEMO_ROCKS = resolve(import.meta.dir, "../../templates/real-film/assets/public/demo/rocks.glb");
const FAB_UID = "5e55e9c5-f523-4ce2-a2e1-e2f6af0f68cc";

const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("real-asset pack export & install round-trip", () => {
  test("refuses to export if film SOURCES.json on disk records a restricted Fab Personal license", () => {
    const root = tempDir("ra-refuse-");
    const packsDir = join(root, "packs");
    const ext = join(root, "ext");
    const film = join(root, "film");
    mkdirSync(packsDir, { recursive: true });
    mkdirSync(ext, { recursive: true });
    mkdirSync(join(film, "assets/public/models"), { recursive: true });
    writeFileSync(join(film, "assets/public/models/secret.glb"), "glb-bytes");
    writeFileSync(
      join(film, "assets/public/models/SOURCES.json"),
      JSON.stringify({
        "secret.glb": {
          title: "Secret Scan",
          author: "Quixel Megascans",
          url: "https://www.fab.com/listings/abc",
          license: "Fab Standard License (Personal tier)",
        },
      }),
    );
    writeFileSync(
      join(packsDir, "spoofed.json"),
      JSON.stringify({
        name: "spoofed",
        local: [
          {
            relPath: "models/secret.glb",
            sourceMeta: {
              title: "Claimed CC0",
              author: "Someone",
              license: "CC0 1.0",
            },
          },
        ],
      }),
    );

    expect(() => exportPack("spoofed", film, { packsDir, externalDir: ext })).toThrow(
      /refusing to export/i,
    );
    expect(existsSync(join(ext, "real/packs/spoofed/models/secret.glb"))).toBe(false);
  });

  test("export + list + install round-trip merges SOURCES.json and honors --skip-fab", async () => {
    const root = tempDir("ra-roundtrip-");
    const ext = join(root, "ext");
    const shelf = join(ext, "real");

    mkdirSync(join(shelf, "polyhaven/tex"), { recursive: true });
    writeFileSync(join(shelf, "polyhaven/tex/bark_diff_2k.jpg"), "diff");
    writeFileSync(join(shelf, "polyhaven/tex/bark_nor_gl_2k.jpg"), "nor");

    mkdirSync(join(shelf, "sketchfab"), { recursive: true });
    copyFileSync(DEMO_ROCKS, join(shelf, "sketchfab/abc123.glb"));

    mkdirSync(join(shelf, "fab", FAB_UID), { recursive: true });
    writeFileSync(
      join(shelf, "fab", FAB_UID, "wardrobe.gltf"),
      JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }] }),
    );

    writeFileSync(
      join(shelf, "catalog.json"),
      JSON.stringify({
        "polyhaven:bark": {
          id: "polyhaven:bark",
          name: "Bark",
          type: "texture",
          res: "2k",
          categories: ["bark"],
          tags: [],
          size: "1.00 x 1.00 m (width x height)",
          license: "CC0 1.0",
          author: "Tester",
          url: "https://polyhaven.com/a/bark",
          files: ["polyhaven/tex/bark_diff_2k.jpg", "polyhaven/tex/bark_nor_gl_2k.jpg"],
          MB: 0.1,
        },
        "sketchfab:abc123": {
          id: "sketchfab:abc123",
          name: "Cool Bucket",
          type: "model",
          categories: [],
          tags: [],
          license: "CC BY 4.0",
          author: "Artist",
          url: "https://sketchfab.com/3d-models/abc123",
          files: ["sketchfab/abc123.glb"],
          MB: 0.1,
        },
        [`fab:${FAB_UID}`]: {
          id: `fab:${FAB_UID}`,
          name: "Historic Wardrobe",
          type: "model",
          res: "2k",
          categories: ["Furniture"],
          tags: [],
          license: "Fab Standard License (Personal tier)",
          author: "Quixel Megascans",
          url: `https://www.fab.com/listings/${FAB_UID}`,
          files: [`fab/${FAB_UID}/wardrobe.gltf`],
          MB: 0.1,
        },
      }),
    );

    const srcFilm = join(root, "src-film");
    mkdirSync(join(srcFilm, "src"), { recursive: true });
    writeFileSync(join(srcFilm, "src/scene.ts"), "");
    mkdirSync(join(srcFilm, "assets/public/models"), { recursive: true });
    mkdirSync(join(srcFilm, "assets/public/textures/spruce-branch"), { recursive: true });
    mkdirSync(join(srcFilm, "assets/public/cast"), { recursive: true });
    copyFileSync(DEMO_ROCKS, join(srcFilm, "assets/public/models/lion.glb"));
    writeFileSync(join(srcFilm, "assets/public/textures/spruce-branch/spruce_branch.png"), "png");
    copyFileSync(DEMO_ROCKS, join(srcFilm, "assets/public/cast/Male_Adult_11.glb"));
    writeFileSync(join(srcFilm, "assets/public/cast/LICENSE-rocketbox.txt"), "MIT License\n");
    writeFileSync(
      join(srcFilm, "assets/public/models/SOURCES.json"),
      JSON.stringify({
        "lion.glb": {
          title: "Lion",
          author: "Animal Animator",
          url: "https://sketchfab.com/3d-models/lion",
          license: "Creative Commons Attribution",
          licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
          changes: "repainted skin",
        },
      }),
    );
    writeFileSync(
      join(srcFilm, "assets/public/cast/SOURCES.json"),
      JSON.stringify({
        "Male_Adult_11.glb": {
          title: "Male_Adult_11: male adult",
          author: "Microsoft Rocketbox",
          url: "https://github.com/microsoft/Microsoft-Rocketbox",
          license: "MIT",
        },
      }),
    );

    const packsDir = join(root, "packs");
    mkdirSync(packsDir, { recursive: true });
    writeFileSync(
      join(packsDir, "actors.json"),
      JSON.stringify({
        name: "actors",
        local: [
          {
            relPath: "models/lion.glb",
            sourceMeta: {
              title: "Lion",
              author: "Animal Animator",
              url: "https://sketchfab.com/3d-models/lion",
              license: "Creative Commons Attribution",
              licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
              changes: "repainted skin",
            },
          },
        ],
        cast: [
          {
            name: "Male_Adult_11",
            licenseFile: "cast/LICENSE-rocketbox.txt",
            sourceMeta: {
              title: "Male_Adult_11: male adult",
              author: "Microsoft Rocketbox",
              url: "https://github.com/microsoft/Microsoft-Rocketbox",
              license: "MIT",
            },
          },
        ],
      }),
    );
    writeFileSync(
      join(packsDir, "world.json"),
      JSON.stringify({
        name: "world",
        assets: [
          { id: "polyhaven:bark", res: "2k" },
          { id: "sketchfab:abc123", rename: "bucket" },
          { id: `fab:${FAB_UID}`, res: "2k", optional: true },
        ],
        local: [
          {
            relPath: "textures/spruce-branch/spruce_branch.png",
            sourceDir: "textures",
            sourceKey: "spruce-branch",
            sourceMeta: {
              title: "Fir Tree 01",
              author: "Rob Tuytel",
              url: "https://polyhaven.com/a/fir_tree_01",
              license: "CC0 1.0",
              licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
            },
          },
        ],
      }),
    );
    writeFileSync(
      join(packsDir, "bundle.json"),
      JSON.stringify({
        name: "bundle",
        includes: ["actors", "world"],
      }),
    );

    const beforeList = listPacks({ packsDir, externalDir: ext });
    expect(beforeList.packs.find((p) => p.name === "bundle")?.shelfReady.ready).toBe(false);

    const exp = exportPack("bundle", srcFilm, { packsDir, externalDir: ext });
    expect(exp.exported.length).toBe(4);
    expect(existsSync(join(shelf, "packs/actors/models/lion.glb"))).toBe(true);
    expect(existsSync(join(shelf, "packs/actors/cast/Male_Adult_11.glb"))).toBe(true);
    expect(existsSync(join(shelf, "packs/actors/cast/LICENSE-rocketbox.txt"))).toBe(true);
    expect(existsSync(join(shelf, "packs/world/textures/spruce-branch/spruce_branch.png"))).toBe(true);

    const afterList = listPacks({ packsDir, externalDir: ext });
    expect(afterList.packs.find((p) => p.name === "bundle")?.shelfReady.ready).toBe(true);

    const destFilm = join(root, "dest-film");
    mkdirSync(join(destFilm, "src"), { recursive: true });
    writeFileSync(join(destFilm, "src/scene.ts"), "");

    const driver = `
      import { getAsset } from ${JSON.stringify(CLI)};
      import { installPack } from ${JSON.stringify(join(import.meta.dir, "../real-asset/pack.ts"))};
      const env = { packsDir: ${JSON.stringify(packsDir)}, externalDir: ${JSON.stringify(ext)}, getAsset };
      const r1 = await installPack("bundle", { film: ${JSON.stringify(destFilm)}, skipFab: true }, env);
      const r2 = await installPack("bundle", { film: ${JSON.stringify(destFilm)}, skipFab: false }, env);
      console.log(JSON.stringify({ r1, r2 }));
    `;
    const run = Bun.spawnSync(["bun", "-e", driver], {
      env: { ...process.env, MC_VAULT_EXTERNAL: ext },
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const { r1: report, r2: reportWithFab } = JSON.parse(run.stdout.toString());

    expect(report.skipped).toEqual([{ item: `fab:${FAB_UID}`, reason: "--skip-fab" }]);
    expect(existsSync(join(destFilm, "assets/public/models/lion.glb"))).toBe(true);
    expect(existsSync(join(destFilm, "assets/public/models/bucket.glb"))).toBe(true);
    expect(existsSync(join(destFilm, "assets/public/textures/bark/surface.json"))).toBe(true);
    expect(existsSync(join(destFilm, "assets/public/textures/spruce-branch/spruce_branch.png"))).toBe(true);
    expect(existsSync(join(destFilm, "assets/public/cast/Male_Adult_11.glb"))).toBe(true);
    expect(existsSync(join(destFilm, "assets/public/cast/LICENSE-rocketbox.txt"))).toBe(true);

    const modelsSources = JSON.parse(
      readFileSync(join(destFilm, "assets/public/models/SOURCES.json"), "utf8"),
    );
    expect(modelsSources["lion.glb"].license).toBe("Creative Commons Attribution");
    expect(modelsSources["bucket.glb"].license).toBe("CC BY 4.0");

    const texturesSources = JSON.parse(
      readFileSync(join(destFilm, "assets/public/textures/SOURCES.json"), "utf8"),
    );
    expect(texturesSources["bark"].license).toBe("CC0 1.0");
    expect(texturesSources["spruce-branch"].license).toBe("CC0 1.0");

    const castSources = JSON.parse(
      readFileSync(join(destFilm, "assets/public/cast/SOURCES.json"), "utf8"),
    );
    expect(castSources["Male_Adult_11.glb"].license).toBe("MIT");

    expect(reportWithFab.skipped).toEqual([]);
    expect(
      existsSync(join(destFilm, "assets/public/models/historic-wardrobe/wardrobe.gltf")),
    ).toBe(true);
  }, 15000);

  test("installUnder keeps a pack's files apart from same-named files the film already has", async () => {
    const root = tempDir("ra-under-");
    const ext = join(root, "ext");
    const packsDir = join(root, "packs");
    const film = join(root, "film");
    mkdirSync(join(ext, "real/packs/world/models"), { recursive: true });
    mkdirSync(join(film, "src"), { recursive: true });
    mkdirSync(join(film, "assets/public/models"), { recursive: true });
    mkdirSync(packsDir, { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    writeFileSync(join(film, "assets/public/models/deer.glb"), "the film's own deer");
    copyFileSync(DEMO_ROCKS, join(ext, "real/packs/world/models/deer.glb"));
    writeFileSync(
      join(packsDir, "world.json"),
      JSON.stringify({
        name: "world",
        installUnder: "worlds/savanna",
        local: [{ relPath: "models/deer.glb", sourceMeta: { title: "World deer", author: "A", license: "CC0 1.0" } }],
      }),
    );

    await installPack("world", { film }, {
      packsDir,
      externalDir: ext,
      getAsset: async () => {
        throw new Error("the pack lists no fetched asset");
      },
    });

    expect(readFileSync(join(film, "assets/public/models/deer.glb"), "utf8")).toBe("the film's own deer");
    expect(readFileSync(join(film, "assets/public/worlds/savanna/models/deer.glb"))).toEqual(readFileSync(DEMO_ROCKS));
    const ledger = JSON.parse(readFileSync(join(film, "assets/public/worlds/savanna/models/SOURCES.json"), "utf8"));
    expect(ledger["deer.glb"].title).toBe("World deer");

    const again = exportPack("world", film, { packsDir, externalDir: join(root, "ext2") });
    expect(again.exported.map((f) => f.relPath)).toEqual(["models/deer.glb"]);
    expect(readFileSync(join(again.packsRoot, "world/models/deer.glb"))).toEqual(readFileSync(DEMO_ROCKS));
  });

  test("--part and --area install only what that piece of a place loads, licence file and motion clip included", async () => {
    const root = tempDir("ra-part-");
    const ext = join(root, "ext");
    const packsDir = join(root, "packs");
    const worldsDir = join(root, "worlds");
    const film = join(root, "film");
    const shelf = join(ext, "real/packs/plaza");
    for (const dir of [packsDir, join(worldsDir, "plaza"), join(shelf, "cast"), join(shelf, "models"), join(film, "src")])
      mkdirSync(dir, { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    for (const file of ["cast/guard.glb", "models/bench.glb"]) copyFileSync(DEMO_ROCKS, join(shelf, file));
    writeFileSync(join(shelf, "cast/LICENSE-cast.txt"), "MIT");
    const sourceMeta = { title: "x", author: "A", license: "CC0 1.0" };
    writeFileSync(
      join(packsDir, "plaza.json"),
      JSON.stringify({
        name: "plaza",
        installUnder: "worlds/plaza",
        assets: [
          { id: `fab:${FAB_UID}`, dir: "worlds/plaza/textures", rename: "stone" },
          { id: "polyhaven:bark", dir: "worlds/plaza/textures", rename: "bark" },
        ],
        local: [
          { relPath: "cast/guard.glb", sourceMeta },
          { relPath: "cast/LICENSE-cast.txt", skipLedger: true, sourceMeta },
          { relPath: "models/bench.glb", sourceMeta },
        ],
        clips: [
          { id: "mixamo:walk", file: "Walk.fbx" },
          { id: "mixamo:wave", file: "Wave.fbx" },
        ],
      }),
    );
    const part = (files: string[]) => ({ label: "x", area: "x", size: [1, 1, 1], files });
    writeFileSync(
      join(worldsDir, "plaza/parts.json"),
      JSON.stringify({
        guard: part(["cast/guard.glb", "textures/bark/surface.json", "../../motion/mixamo/Walk.fbx"]),
        ghost: part(["models/not-in-the-pack.glb"]),
      }),
    );
    const area = (files: string[]) => ({ label: "x", about: "x", size: [1, 1, 1], faces: "x", view: "x", still: "x", files, mb: 1 });
    writeFileSync(
      join(worldsDir, "plaza/areas.json"),
      JSON.stringify({
        gate: area(["cast/guard.glb"]),
        garden: area(["models/bench.glb", "textures/bark/surface.json"]),
        roof: area([]),
      }),
    );
    const install = (id: string, areas?: string[]) =>
      installPack("plaza", { film, ...(areas ? { areas } : { part: id }) }, {
        packsDir,
        worldsDir,
        externalDir: ext,
        getAsset: async (id, opts) => {
          const loadPath = id === "mixamo:walk" ? `${opts.dir}/Walk.fbx` : `${opts.dir}/${opts.as}/surface.json`;
          mkdirSync(join(film, "assets/public", loadPath, ".."), { recursive: true });
          writeFileSync(join(film, "assets/public", loadPath), "{}");
          return { id, type: "x", license: "x", files: [], downloaded: true, loadPath };
        },
      });

    const report = await install("guard");

    expect(report.installedLocal.map((l) => l.relPath)).toEqual([
      "worlds/plaza/cast/guard.glb",
      "worlds/plaza/cast/LICENSE-cast.txt",
    ]);
    expect(report.installedAssets.map((a) => a.loadPath)).toEqual([
      "worlds/plaza/textures/bark/surface.json",
      "motion/mixamo/Walk.fbx",
    ]);
    expect(existsSync(join(film, "assets/public/worlds/plaza/models/bench.glb"))).toBe(false);
    await expect(install("ghost")).rejects.toThrow("models/not-in-the-pack.glb");
    await expect(install("fountain")).rejects.toThrow('no part "fountain"');

    const both = await install("", ["gate", "garden"]);
    expect(both.installedLocal.map((l) => l.relPath)).toEqual([
      "worlds/plaza/cast/guard.glb",
      "worlds/plaza/models/bench.glb",
      "worlds/plaza/cast/LICENSE-cast.txt",
    ]);
    expect(both.installedAssets.map((a) => a.loadPath)).toEqual(["worlds/plaza/textures/bark/surface.json"]);
    await expect(install("", ["cellar"])).rejects.toThrow('no area "cellar" (gate, garden, roof)');
    await expect(install("", ["roof"])).rejects.toThrow('which files area "roof" loads');
  });
});
