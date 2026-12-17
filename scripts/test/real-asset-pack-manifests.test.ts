import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  expandPackLayers,
  installPack,
  loadPackManifest,
  resolvePacksStorage,
  validatePackManifest,
} from "../real-asset/pack";

const CLI = join(import.meta.dir, "../real-asset.ts");
const DEMO_ROCKS = resolve(
  import.meta.dir,
  "../../templates/real-film/assets/public/demo/rocks.glb",
);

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
