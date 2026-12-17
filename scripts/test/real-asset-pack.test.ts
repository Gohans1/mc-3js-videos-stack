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

import {
  expandPackLayers,
  exportPack,
  installPack,
  listPacks,
  loadPackManifest,
  resolvePacksStorage,
  validatePackManifest,
} from "../real-asset/pack";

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

const runCli = (args: string[], env: Record<string, string | undefined> = {}) => {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) merged[k] = v;
  }
  return Bun.spawnSync(["bun", CLI, ...args], { env: merged });
};

describe("real-asset pack manifests", () => {
  test("all 12 repo packs validate cleanly with zero Mixamo FBX or Fab Personal files in local[]", () => {
    const packsDir = resolve(import.meta.dir, "../real-asset/packs");
    const expected = [
      "wildlife-actors",
      "savanna-enclosure",
      "savanna-plains",
      "living-room-home",
      "forest-clearing",
      "lion-stare",
      "mangrove-trees",
      "crocodile-actors",
      "tropical-beach",
      "mangrove-river",
      "science-lab",
      "homesick-crocodile",
    ];
    for (const name of expected) {
      const layers = expandPackLayers(name, packsDir);
      expect(layers.length).toBeGreaterThanOrEqual(1);
      for (const layer of layers) {
        for (const a of layer.manifest.assets ?? []) {
          expect(a.id.startsWith("mixamo:")).toBe(false);
        }
        for (const l of layer.manifest.local ?? []) {
          expect(l.relPath.endsWith(".fbx")).toBe(false);
          expect(l.sourceMeta.license).not.toMatch(/Fab Standard|Personal tier|Mixamo/i);
        }
        for (const c of layer.manifest.cast ?? []) {
          expect(c.sourceMeta?.license ?? "").not.toMatch(/Fab Standard|Personal tier|Mixamo/i);
        }
      }
    }
    const lionUmbrella = expandPackLayers("lion-stare", packsDir).map((l) => l.packName);
    expect(lionUmbrella).toEqual([
      "wildlife-actors",
      "savanna-enclosure",
      "savanna-plains",
      "living-room-home",
      "forest-clearing",
      "lion-stare",
    ]);
    const crocUmbrella = expandPackLayers("homesick-crocodile", packsDir).map((l) => l.packName);
    expect(crocUmbrella).toEqual([
      "crocodile-actors",
      "mangrove-trees",
      "tropical-beach",
      "mangrove-river",
      "science-lab",
      "homesick-crocodile",
    ]);
  });

  test("validatePackManifest rejects Fab Personal in local[], Mixamo in assets[], and unsafe relPath", () => {
    expect(() =>
      validatePackManifest(
        {
          name: "bad-fab",
          local: [
            {
              relPath: "models/wardrobe.glb",
              sourceMeta: {
                title: "Wardrobe",
                author: "Quixel Megascans",
                url: "https://www.fab.com/listings/123",
                license: "Fab Standard License (Personal tier)",
              },
            },
          ],
        },
        "bad-fab",
      ),
    ).toThrow(/restricted/i);

    expect(() =>
      validatePackManifest({
        name: "bad-mixamo",
        assets: [{ id: "mixamo:12345678-1234-1234-1234-123456789012" }],
      }),
    ).toThrow(/Mixamo/i);

    expect(() =>
      validatePackManifest({
        name: "bad-path",
        local: [
          {
            relPath: "../escape.glb",
            sourceMeta: { title: "X", author: "Y", license: "CC0 1.0" },
          },
        ],
      }),
    ).toThrow(/unsafe relPath/i);
  });

  test("resolvePacksStorage falls back to <localVault>/real-packs when externalDir does not exist", () => {
    const root = tempDir("ra-fallback-");
    const missingExt = join(root, "unplugged-drive");
    const localVault = join(root, "vault");
    const resolved = resolvePacksStorage({ externalDir: missingExt, localVault });
    expect(resolved.usingFallback).toBe(true);
    expect(resolved.packsRoot).toBe(join(localVault, "real-packs"));
  });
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

  test("CLI pack list --json works end-to-end", () => {
    const res = runCli(["pack", "list", "--json"]);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const data = JSON.parse(res.stdout.toString());
    const names = data.packs.map((p: { name: string }) => p.name);
    expect(names).toContain("lion-stare");
    expect(names).toContain("wildlife-actors");
    expect(names).toContain("living-room-home");
    expect(names).toContain("mangrove-trees");
    expect(names).toContain("crocodile-actors");
    expect(names).toContain("tropical-beach");
    expect(names).toContain("mangrove-river");
    expect(names).toContain("science-lab");
    expect(names).toContain("homesick-crocodile");
  }, 15000);

  test("living-room-home and savanna-enclosure manifests match set texture and 1k model paths, skipLedger rejects Fab Personal, and required cast licenseFile is enforced", async () => {
    const packsDir = resolve(import.meta.dir, "../real-asset/packs");
    const home = loadPackManifest("living-room-home", packsDir);
    const homeAssets = new Map((home.assets ?? []).map((a) => [a.id, a]));
    expect(homeAssets.get("polyhaven:withered_grass")?.res).toBe("2k");
    expect(homeAssets.has("polyhaven:red_laterite_soil_stones")).toBe(false);
    expect(homeAssets.get("polyhaven:mid_century_lounge_chair")?.res).toBe("2k");
    expect(homeAssets.get("polyhaven:book_encyclopedia_set_01")?.res).toBe("2k");
    expect(homeAssets.get("polyhaven:boombox")?.res).toBe("2k");

    const enclosure = loadPackManifest("savanna-enclosure", packsDir);
    const enclosureIds = new Set((enclosure.assets ?? []).map((a) => a.id));
    expect(enclosureIds.has("polyhaven:withered_grass")).toBe(true);
    expect(enclosureIds.has("polyhaven:sparse_grass")).toBe(false);

    const beach = loadPackManifest("tropical-beach", packsDir);
    const beachAssets = new Map((beach.assets ?? []).map((a) => [a.id, a]));
    expect(beach.includes).toEqual(["mangrove-trees"]);
    expect(beachAssets.get("polyhaven:plastic_monobloc_chair_01")?.res).toBe("2k");
    expect(beachAssets.get("sketchfab:45a169ef98804f06a9b7a4af1a04d6f9")?.optional).toBe(true);

    const river = loadPackManifest("mangrove-river", packsDir);
    expect(river.includes).toEqual(["mangrove-trees"]);
    expect(river.local?.find((l) => l.relPath === "models/great-egret.glb")?.optional).toBe(true);

    const lab = loadPackManifest("science-lab", packsDir);
    expect(lab.includes).toEqual(["mangrove-trees"]);
    expect((lab.assets ?? []).some((a) => a.rename === "chem-lab")).toBe(true);

    const crocActors = loadPackManifest("crocodile-actors", packsDir);
    expect(crocActors.local?.map((l) => l.relPath)).toEqual([
      "models/nile-crocodile-4k.glb",
      "models/great-egret.glb",
    ]);
    expect(crocActors.cast?.length).toBe(5);

    expect(() =>
      validatePackManifest({
        name: "skip-ledger-fab",
        local: [
          {
            relPath: "models/wardrobe.glb",
            skipLedger: true,
            sourceMeta: {
              title: "Wardrobe",
              author: "Quixel Megascans",
              url: "https://www.fab.com/listings/123",
              license: "Fab Standard License (Personal tier)",
            },
          },
        ],
      }),
    ).toThrow(/restricted/i);

    const root = tempDir("ra-cast-lic-");
    const ext = join(root, "ext");
    const customPacks = join(root, "packs");
    const film = join(root, "film");
    mkdirSync(join(ext, "real/packs/cast-only/cast"), { recursive: true });
    mkdirSync(customPacks, { recursive: true });
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src/scene.ts"), "");
    copyFileSync(DEMO_ROCKS, join(ext, "real/packs/cast-only/cast/Male_Adult_11.glb"));
    writeFileSync(
      join(customPacks, "cast-only.json"),
      JSON.stringify({
        name: "cast-only",
        cast: [
          {
            name: "Male_Adult_11",
            licenseFile: "cast/LICENSE-rocketbox.txt",
          },
        ],
      }),
    );

    await expect(
      installPack(
        "cast-only",
        { film },
        {
          packsDir: customPacks,
          externalDir: ext,
          getAsset: async () => {
            throw new Error("unexpected getAsset call");
          },
        },
      ),
    ).rejects.toThrow(/missing files[\s\S]*LICENSE-rocketbox\.txt/);
  });
});
