import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";

import { MC } from "./mc";

type Pack = {
  includes?: string[];
  assets?: { id: string; res?: string; rename?: string; optional?: boolean }[];
  local?: { relPath: string; optional?: boolean; sourceMeta: { license: string } }[];
  cast?: { sourceMeta?: { license?: string } }[];
};
const packsDir = resolve(import.meta.dir, "../real-asset/packs");
const pack = (name: string): Promise<Pack> => Bun.file(join(packsDir, `${name}.json`)).json();

describe("real-asset pack manifests", () => {
  test("no repo pack carries a Mixamo FBX or a Fab Personal file", async () => {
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
      const { assets = [], local = [], cast = [] } = await pack(name);
      for (const a of assets) expect(a.id.startsWith("mixamo:")).toBe(false);
      for (const l of local) {
        expect(l.relPath.endsWith(".fbx")).toBe(false);
        expect(l.sourceMeta.license).not.toMatch(/Fab Standard|Personal tier|Mixamo/i);
      }
      for (const c of cast) expect(c.sourceMeta?.license ?? "").not.toMatch(/Fab Standard|Personal tier|Mixamo/i);
    }
    expect((await pack("lion-stare")).includes).toEqual([
      "wildlife-actors",
      "savanna-enclosure",
      "savanna-plains",
      "living-room-home",
      "forest-clearing",
    ]);
    expect((await pack("homesick-crocodile")).includes).toEqual(["crocodile-actors", "tropical-beach", "mangrove-river", "science-lab"]);
  });

  test("CLI pack list --json works end-to-end", () => {
    const res = Bun.spawnSync([MC, "real-asset", "pack", "list", "--json"]);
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

  test("living-room-home and savanna-enclosure manifests match set texture and 1k model paths", async () => {
    const home = await pack("living-room-home");
    const homeAssets = new Map((home.assets ?? []).map((a) => [a.id, a]));
    expect(homeAssets.get("polyhaven:withered_grass")?.res).toBe("2k");
    expect(homeAssets.has("polyhaven:red_laterite_soil_stones")).toBe(false);
    expect(homeAssets.get("polyhaven:mid_century_lounge_chair")?.res).toBe("2k");
    expect(homeAssets.get("polyhaven:book_encyclopedia_set_01")?.res).toBe("2k");
    expect(homeAssets.get("polyhaven:boombox")?.res).toBe("2k");

    const enclosure = await pack("savanna-enclosure");
    const enclosureIds = new Set((enclosure.assets ?? []).map((a) => a.id));
    expect(enclosureIds.has("polyhaven:withered_grass")).toBe(true);
    expect(enclosureIds.has("polyhaven:sparse_grass")).toBe(false);

    const beach = await pack("tropical-beach");
    const beachAssets = new Map((beach.assets ?? []).map((a) => [a.id, a]));
    expect(beach.includes).toEqual(["mangrove-trees"]);
    expect(beachAssets.get("polyhaven:plastic_monobloc_chair_01")?.res).toBe("2k");
    expect(beachAssets.get("sketchfab:45a169ef98804f06a9b7a4af1a04d6f9")?.optional).toBe(true);

    const river = await pack("mangrove-river");
    expect(river.includes).toEqual(["mangrove-trees"]);
    expect(river.local?.find((l) => l.relPath === "models/great-egret.glb")?.optional).toBe(true);

    const lab = await pack("science-lab");
    expect(lab.includes).toEqual(["mangrove-trees"]);
    expect((lab.assets ?? []).some((a) => a.rename === "chem-lab")).toBe(true);

    const crocActors = await pack("crocodile-actors");
    expect(crocActors.local?.map((l) => l.relPath)).toEqual([
      "models/nile-crocodile-4k.glb",
      "models/great-egret.glb",
    ]);
    expect(crocActors.cast?.length).toBe(5);
  });
});
