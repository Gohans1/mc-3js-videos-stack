import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

import {
  buildCastSheet,
  type CastListEntry,
  filterCastList,
  filterMpfbAssets,
  findMpfbDataDir,
  lookSummary,
  parseAssetsArgs,
  parseMpfbHeader,
  scanMpfbAssets,
} from "../real-cast/browse";
import { avatarsOf, fetchRocketboxPreview } from "../real-cast/rocketbox";
import { ROOT } from "../vault.mjs";

const blob = (path: string, size = 1) => ({ path, type: "blob", size });

const TINY_PNG = await sharp({
  create: { width: 16, height: 16, channels: 4, background: { r: 200, g: 80, b: 60, alpha: 1 } },
})
  .png()
  .toBuffer();

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("avatarsOf captures Rocketbox official preview PNGs and group", () => {
  test("captures <Name>.png as preview and extracts group without polluting textures", () => {
    const police = "Assets/Avatars/Professions/Police_Male_01";
    const [avatar] = avatarsOf([
      blob(`${police}/Police_Male_01.png`, 42000),
      blob(`${police}/Other.png`, 100),
      blob(`${police}/Export/Police_Male_01_facial.fbx`, 500000),
      blob(`${police}/Textures/m220_body_color.tga`, 200000),
      blob(`${police}/Textures/m220_head_color.png`, 500),
      blob(`${police}/Textures/m220_body.mat`, 100),
    ]);

    expect(avatar).toBeDefined();
    expect(avatar!.group).toBe("Professions");
    expect(avatar!.preview).toEqual(blob(`${police}/Police_Male_01.png`, 42000));
    expect(avatar!.textures.map((t) => t.path)).toEqual([
      `${police}/Textures/m220_body_color.tga`,
      `${police}/Textures/m220_head_color.png`,
    ]);
  });

  test("leaves preview undefined when no matching <Name>.png exists", () => {
    const adult = "Assets/Avatars/Adults/Male_Adult_01";
    const [avatar] = avatarsOf([
      blob(`${adult}/Export/Male_Adult_01_facial.fbx`),
      blob(`${adult}/Textures/m001_body_color.tga`),
    ]);

    expect(avatar).toBeDefined();
    expect(avatar!.group).toBe("Adults");
    expect(avatar!.preview).toBeUndefined();
  });
});

describe("fetchRocketboxPreview caches preview PNGs under the Rocketbox shelf", () => {
  test("returns undefined when avatar has no preview entry", async () => {
    const shelf = makeTempDir("real-cast-shelf-");
    const [avatar] = avatarsOf([
      blob("Assets/Avatars/Adults/Male_Adult_01/Export/Male_Adult_01_facial.fbx"),
      blob("Assets/Avatars/Adults/Male_Adult_01/Textures/m001_body_color.tga"),
    ]);

    const got = await fetchRocketboxPreview(avatar!, shelf);
    expect(got).toBeUndefined();
  });

  test("returns cached preview path directly when already present at expected size", async () => {
    const shelf = makeTempDir("real-cast-shelf-");
    const rel = "Professions/Police_Male_01/Police_Male_01.png";
    const cachedAt = join(shelf, rel);
    mkdirSync(join(shelf, "Professions", "Police_Male_01"), { recursive: true });
    writeFileSync(cachedAt, TINY_PNG);

    const [avatar] = avatarsOf([
      blob(`Assets/Avatars/${rel}`, TINY_PNG.length),
      blob("Assets/Avatars/Professions/Police_Male_01/Export/Police_Male_01_facial.fbx"),
      blob("Assets/Avatars/Professions/Police_Male_01/Textures/m220_body_color.tga"),
    ]);

    const got = await fetchRocketboxPreview(avatar!, shelf);
    expect(got).toBe(cachedAt);
  });
});

describe("filterCastList filters recipe and Rocketbox cast entries by query words", () => {
  const entries: CastListEntry[] = [
    { name: "man_middle", who: "man, about 45, work overalls", source: "recipe" },
    {
      name: "rocketbox:Construction_Male_01",
      who: "construction male",
      source: "rocketbox",
      group: "Professions",
    },
    {
      name: "rocketbox:Police_Female_01",
      who: "police female",
      source: "rocketbox",
      group: "Professions",
    },
    {
      name: "rocketbox:Male_Adult_08",
      who: "male adult",
      source: "rocketbox",
      group: "Adults",
    },
  ];

  test("returns all entries when query words are empty", () => {
    expect(filterCastList(entries, [])).toEqual(entries);
  });

  test("matches case-insensitively across name, group, and who", () => {
    expect(filterCastList(entries, ["CONSTRUCTION"]).map((e) => e.name)).toEqual([
      "rocketbox:Construction_Male_01",
    ]);
    expect(filterCastList(entries, ["professions", "female"]).map((e) => e.name)).toEqual([
      "rocketbox:Police_Female_01",
    ]);
    expect(filterCastList(entries, ["overalls"]).map((e) => e.name)).toEqual(["man_middle"]);
  });

  test("requires every query word to match", () => {
    expect(filterCastList(entries, ["construction", "female"])).toEqual([]);
  });

  test("male and man are whole words, not the tail of female and woman", () => {
    const women: CastListEntry[] = [
      { name: "woman_old", who: "woman, about 70", source: "recipe" },
      { name: "rocketbox:Female_Adult_01", who: "female adult", source: "rocketbox" },
    ];
    expect(filterCastList([...entries, ...women], ["male", "adult"]).map((e) => e.name)).toEqual([
      "rocketbox:Male_Adult_08",
    ]);
    expect(filterCastList([...entries, ...women], ["man"]).map((e) => e.name)).toEqual(["man_middle"]);
  });
});

describe("findMpfbDataDir locates MPFB user data without launching Blender", () => {
  test("picks the highest numeric Blender version folder that contains mpfb/data", () => {
    const fakeAppData = makeTempDir("real-cast-appdata-");
    const blenderRoot = join(fakeAppData, "Blender Foundation", "Blender");
    const v42 = join(blenderRoot, "4.2", "extensions", ".user", "user_default", "mpfb", "data");
    const v52 = join(blenderRoot, "5.2", "extensions", ".user", "user_default", "mpfb", "data");
    const v100 = join(blenderRoot, "10.0", "extensions", ".user", "user_default", "mpfb", "data");
    mkdirSync(v42, { recursive: true });
    mkdirSync(v52, { recursive: true });
    mkdirSync(v100, { recursive: true });

    const found = findMpfbDataDir({
      platform: "win32",
      env: { APPDATA: fakeAppData },
      home: fakeAppData,
    });
    expect(found).toBe(v100);
  });

  test("prefers explicit MPFB_DATA env override when it exists", () => {
    const custom = makeTempDir("real-cast-mpfb-env-");
    const found = findMpfbDataDir({
      platform: "win32",
      env: { MPFB_DATA: custom },
      home: custom,
    });
    expect(found).toBe(custom);
  });
});

describe("parseMpfbHeader and scanMpfbAssets read license and tags like build.py", () => {
  test("parses CC0, CC BY, explicitly released CC0, and blocked licenses", () => {
    const cc0 = parseMpfbHeader(
      "# Exported from MakeClothes\n# author Alice\n# license CC0\ntag Jacket\ntag Male\n",
    );
    expect(cc0.author).toBe("Alice");
    expect(cc0.license?.name).toBe("CC0 1.0");
    expect(cc0.tags).toEqual(["Jacket", "Male"]);

    const explicitCc0 = parseMpfbHeader(
      "# This asset was explicitly released as CC0 in september 2020\ntag african\n",
    );
    expect(explicitCc0.license?.name).toBe("CC0 1.0");
    expect(explicitCc0.tags).toEqual(["african"]);

    const blocked = parseMpfbHeader(
      "# author Bob\n# license AGPL3 (see also http://www.makehuman.org)\n",
    );
    expect(blocked.author).toBe("Bob");
    expect(blocked.license).toBeUndefined();
    expect(blocked.rawLicense).toContain("AGPL3");
  });

  test("parses # <author> - CC0 headers while keeping AGPL3-with-CC0-URL and CC-BY-NC-SA blocked", () => {
    const cortu = parseMpfbHeader(
      "# Cortu Johnstone - CC0\n\nuuid dd9913f2-a440-41c3-9f20-05e4eebc500a\ntag Pants\n",
    );
    expect(cortu.author).toBe("Cortu Johnstone");
    expect(cortu.rawLicense).toBe("CC0");
    expect(cortu.license?.name).toBe("CC0 1.0");
    expect(cortu.tags).toEqual(["Pants"]);

    const explicitAuthor = parseMpfbHeader("# author Explicit Maker\n# Fallback Maker - cc0\n");
    expect(explicitAuthor.author).toBe("Explicit Maker");
    expect(explicitAuthor.license?.name).toBe("CC0 1.0");

    const explicitLicenseWins = parseMpfbHeader("# Cortu Johnstone - CC0\n# license CC-BY-NC-SA\n");
    expect(explicitLicenseWins.license).toBeUndefined();

    const agplWithCc0Url = parseMpfbHeader(
      "# author Tio Megaman X\n# license AGPL3 (see also http://www.CC0\n",
    );
    expect(agplWithCc0Url.author).toBe("Tio Megaman X");
    expect(agplWithCc0Url.license).toBeUndefined();

    const ccByNcSa = parseMpfbHeader(
      "# author grinsegold\n# Licensed under CC-BY-NC-SA (https://en.wikipedia.org/wiki/Creative_Commons_license)\n",
    );
    expect(ccByNcSa.license).toBeUndefined();
  });

  test("scans MPFB folders, detects .thumb files, and filters blocked assets by default", () => {
    const mpfb = makeTempDir("real-cast-mpfb-");
    const addAsset = (kind: string, name: string, ext: string, content: string, thumb = true) => {
      const dir = join(mpfb, kind, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.${ext}`), content);
      if (thumb) writeFileSync(join(dir, `${name}.thumb`), TINY_PNG);
    };

    addAsset(
      "clothes",
      "work_jacket",
      "mhclo",
      "# author Jane\n# license CC BY 4.0\ntag Workwear\ntag Jacket\n",
    );
    addAsset("clothes", "agpl_jacket", "mhclo", "# author Carl\n# license AGPL3\ntag Jacket\n");
    addAsset(
      "skins",
      "young_caucasian_male",
      "mhmat",
      "# This asset was explicitly released as CC0\ntag young\n",
    );
    addAsset("skins", "unlicensed_skin", "mhmat", "# This file is licensed AGPLv3\nname custom\n");

    const clothes = scanMpfbAssets(mpfb, ["clothes"]);
    expect(clothes).toHaveLength(2);
    expect(clothes.find((a) => a.name === "work_jacket")).toMatchObject({
      kind: "clothes",
      name: "work_jacket",
      author: "Jane",
      license: "CC BY 4.0",
      ok: true,
      tags: ["Workwear", "Jacket"],
    });
    expect(clothes.find((a) => a.name === "work_jacket")?.thumb).toEndWith("work_jacket.thumb");

    const defaultFiltered = filterMpfbAssets(clothes, ["jacket"]);
    expect(defaultFiltered.items.map((a) => a.name)).toEqual(["work_jacket"]);
    expect(defaultFiltered.hiddenBlocked).toBe(1);

    const withBlocked = filterMpfbAssets(clothes, ["jacket"], { includeBlocked: true });
    expect(withBlocked.items.map((a) => a.name)).toEqual(["agpl_jacket", "work_jacket"]);
    expect(withBlocked.hiddenBlocked).toBe(0);

    const skins = scanMpfbAssets(mpfb, ["skins"]);
    const usableSkins = filterMpfbAssets(skins, []);
    expect(usableSkins.items.map((a) => a.name)).toEqual(["young_caucasian_male"]);
    expect(usableSkins.hiddenBlocked).toBe(1);
  });
});

describe("buildCastSheet generates contact sheets from .png and .thumb PNGs", () => {
  test("tiles synthetic .png and .thumb images into a non-empty contact sheet JPG", () => {
    const work = makeTempDir("real-cast-sheet-");
    const pngPath = join(work, "Construction_Male_01.png");
    const thumbPath = join(work, "work_jacket.thumb");
    writeFileSync(pngPath, TINY_PNG);
    writeFileSync(thumbPath, TINY_PNG);

    const outDir = join(work, "out");
    const sheets = buildCastSheet(
      ROOT,
      [
        { id: "rocketbox:Construction_Male_01", path: pngPath },
        { id: "clothes/work_jacket", path: thumbPath },
      ],
      outDir,
    );

    expect(sheets.length).toBe(1);
    expect(existsSync(sheets[0]!)).toBe(true);
    expect(statSync(sheets[0]!).size).toBeGreaterThan(0);
  });

  test("lookSummary states numbering matches shown thumbnails rather than full list order", () => {
    const summary = lookSummary(["/tmp/sheet-1.jpg"], 36, 79);
    expect(summary).toContain("sheet: /tmp/sheet-1.jpg");
    expect(summary).not.toContain("numbered in list order");
    expect(summary).toContain("shown thumbnails");
    expect(summary).toContain("entries without previews are skipped");
    expect(summary).toContain("each tile carries its id");
    expect(summary).toContain("79 more not shown");
  });
});

describe("parseAssetsArgs extracts kind and query words regardless of flag order", () => {
  test("reads kind immediately after --assets or --wardrobe and keeps remaining words as query", () => {
    expect(
      parseAssetsArgs(["--assets", "clothes", "jacket", "--look"], ["clothes", "jacket"]),
    ).toEqual({
      kind: "clothes",
      words: ["jacket"],
    });
    expect(
      parseAssetsArgs(["jacket", "--assets", "clothes", "--look"], ["jacket", "clothes"]),
    ).toEqual({
      kind: "clothes",
      words: ["jacket"],
    });
    expect(parseAssetsArgs(["--wardrobe", "all", "beard"], ["all", "beard"])).toEqual({
      kind: "all",
      words: ["beard"],
    });
    expect(parseAssetsArgs(["--assets", "--json"], [])).toEqual({
      kind: undefined,
      words: [],
    });
  });
});

describe("real-cast preflights MPFB assets and licenses before spawning Blender", () => {
  test("fails fast listing all missing and blocked assets without invoking Blender", () => {
    const mpfb = makeTempDir("real-cast-preflight-mpfb-");
    const film = makeTempDir("real-cast-preflight-film-");
    mkdirSync(join(film, "src"), { recursive: true });
    writeFileSync(join(film, "src", "scene.ts"), "export {};\n");

    const writeAsset = (kind: string, name: string, ext: string, content: string) => {
      const dir = join(mpfb, kind, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.${ext}`), content);
    };
    writeAsset("skins", "good_skin", "mhmat", "# license CC0\n");
    writeAsset("skins", "blocked_skin", "mhmat", "# license AGPL3\n");
    writeAsset("clothes", "blocked_hat", "mhclo", "# license CC-BY-NC-SA\n");
    writeAsset("eyes", "high-poly", "mhclo", "# license CC0\n");

    const recipePath = join(film, "recipe.json");
    writeFileSync(
      recipePath,
      JSON.stringify({
        bad_person: {
          who: "tester",
          skin: "good_skin",
          assets: [
            ["eyes", "high-poly"],
            ["clothes", "missing_coat"],
            ["clothes", "blocked_hat"],
          ],
        },
        bad_skin_person: {
          who: "tester 2",
          skin: "blocked_skin",
          assets: [["hair", "missing_hair"]],
        },
      }),
    );

    const run = spawnSync(
      "bun",
      [join(ROOT, "scripts/real-cast.ts"), "--recipe", recipePath, "--film", film],
      {
        cwd: ROOT,
        env: { ...process.env, MPFB_DATA: mpfb, BLENDER: "definitely-not-called-blender" },
        encoding: "utf8",
      },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).not.toContain("Blender failed");
    expect(run.stderr).toContain("clothes/missing_coat");
    expect(run.stderr).toContain("clothes/blocked_hat");
    expect(run.stderr).toContain("skins/blocked_skin");
    expect(run.stderr).toContain("hair/missing_hair");
  });
});
