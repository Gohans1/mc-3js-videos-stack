import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildCliInvocation, findCliCommand } from "../../packages/live-studio/src/cli-catalog";
import {
  defaultRes,
  formatList,
  matchScore,
  resolveSearchOptions,
  upsertItem,
  wholeWordHits,
  wordHits,
} from "../real-asset/lists";

const ID = "mixamo:c9cbf8c2-b96c-11e4-a802-0aaa78deedf9";

describe("upsertItem keeps one restore entry per asset and variant", () => {
  test("a new asset is appended", () => {
    expect(
      upsertItem([{ id: "polyhaven:a", res: "1k" }], { id: "polyhaven:b", res: "2k" }),
    ).toEqual([
      { id: "polyhaven:a", res: "1k" },
      { id: "polyhaven:b", res: "2k" },
    ]);
  });

  test("the travelling and the in-place clip of one Mixamo id are two entries", () => {
    expect(upsertItem([{ id: ID }], { id: ID, inplace: true })).toEqual([
      { id: ID },
      { id: ID, inplace: true },
    ]);
  });

  test("a higher resolution replaces the entry; a lower one or the same entry changes nothing", () => {
    const list = [{ id: "fab:x", res: "2k" }];
    expect(upsertItem(list, { id: "fab:x", res: "4k" })).toEqual([{ id: "fab:x", res: "4k" }]);
    expect(upsertItem(list, { id: "fab:x", res: "1k" })).toBeUndefined();
    expect(upsertItem(list, { id: "fab:x", res: "2k" })).toBeUndefined();
  });
});

test("formatList writes one entry per line, as the committed lists are formatted", () => {
  expect(
    formatList([
      { id: "fab:x", res: "2k" },
      { id: ID, inplace: true },
    ]),
  ).toBe(`[\n  { "id": "fab:x", "res": "2k" },\n  { "id": "${ID}", "inplace": true }\n]\n`);
});

describe("defaultRes chooses the resolution get and stock fetch", () => {
  test("what was asked, over everything else", () => {
    expect(defaultRes("polyhaven:a", "4k", "2k")).toBe("4k");
  });

  test("what the shelf holds when nothing was asked, so get copies instead of downloading", () => {
    expect(defaultRes("polyhaven:a", undefined, "2k")).toBe("2k");
  });

  test("otherwise 2k for Fab and 1k for the rest", () => {
    expect(defaultRes("fab:x")).toBe("2k");
    expect(defaultRes("ambientcg:a")).toBe("1k");
  });

  test("4k for an HDRI, whose backdrop fills the frame behind the set", () => {
    expect(defaultRes("polyhaven:sky", undefined, undefined, "hdri")).toBe("4k");
    expect(defaultRes("polyhaven:sky", undefined, "2k", "hdri")).toBe("2k");
  });
});

describe("wordHits counts how many query words start a word of a shelf entry", () => {
  test("a word matches the start of any word in the fields, camelCase and snake_case split", () => {
    expect(wordHits(["polyhaven:sand_rocks_small_01"], ["rock"])).toBe(1);
    expect(wordHits(["polyhaven:ArmChair_01", "Arm Chair 01"], ["chair"])).toBe(1);
  });

  test("a word inside another word does not match", () => {
    expect(wordHits(["Bboy Uprock Indian Step"], ["rock"])).toBe(0);
    expect(wordHits(["Pot Enamel 01", "crockery"], ["rock"])).toBe(0);
  });

  test("an entry matching some of the words still counts, fewer than one matching all", () => {
    expect(wordHits(["Running Tired To Dizzy"], ["tired", "walk"])).toBe(1);
    expect(wordHits(["Tired Walk"], ["tired", "walk"])).toBe(2);
  });
});

describe("wholeWordHits counts query words matching a whole word or its plural", () => {
  test("car matches car and cars, not carrot", () => {
    expect(wholeWordHits(["Old Car 01"], ["car"])).toBe(1);
    expect(wholeWordHits(["parked cars"], ["car"])).toBe(1);
    expect(wholeWordHits(["Carrot Cake"], ["car"])).toBe(0);
  });
});

describe("matchScore ranks results: whole words over word starts, names over tags", () => {
  test("car ranks the covered car above the carrot cake", () => {
    expect(matchScore(["Covered Car"], "Covered Car", ["car"])).toBeGreaterThan(
      matchScore(["Carrot Cake"], "Carrot Cake", ["car"]),
    );
  });

  test("hard sun ranks a hard-sun sky above a soft sunset named with sun", () => {
    expect(
      matchScore(["Kloofendal 43d Clear", "hard sun at azimuth 54"], "Kloofendal 43d Clear", [
        "hard",
        "sun",
      ]),
    ).toBeGreaterThan(
      matchScore(["Venice Sunset", "soft light"], "Venice Sunset", ["hard", "sun"]),
    );
  });
});

test("real-asset CLI accepts --kind as an alias for --type and rejects passing both", () => {
  const cli = `${import.meta.dir}/../real-asset.ts`;
  const ok = Bun.spawnSync(["bun", cli, "shelf", "zzznomatch999", "--kind", "motion"], {
    env: { ...process.env, REAL_ASSET_MEANING: "off" },
  });
  expect(ok.exitCode, ok.stderr.toString()).toBe(0);

  const both = Bun.spawnSync(["bun", cli, "search", "barrel", "--type", "model", "--kind", "hdri"]);
  expect(both.exitCode).toBe(2);
  expect(both.stderr.toString()).toMatch(/not both/);
});

describe("tokenized query matching handles hyphenated, underscored, prefixed and camelCase queries", () => {
  test("wordHits and wholeWordHits split query terms the same way indexed fields are split", () => {
    expect(wordHits(["mixamo:abc", "Walking", "mixamo in-place", "in place"], ["in-place"])).toBe(
      2,
    );
    expect(
      wordHits(["polyhaven:venice_sunset", "Venice Sunset", "sunrise-sunset"], ["sunrise-sunset"]),
    ).toBe(2);
    expect(wordHits(["polyhaven:Barrel_01", "Barrel 01"], ["Barrel_01"])).toBe(2);
    expect(
      wordHits(["ambientcg:AsphaltDamage001", "Asphalt Damage 001"], ["AsphaltDamage001"]),
    ).toBe(2);
    expect(
      wholeWordHits(
        ["polyhaven:wooden_stool_02", "Wooden Stool 02"],
        ["polyhaven:wooden_stool_02"],
      ),
    ).toBe(4);
  });

  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  test("real-asset shelf matches in-place, sunrise-sunset, Barrel_01, AsphaltDamage001 and polyhaven:wooden_stool_02", () => {
    const ext = mkdtempSync(join(tmpdir(), "lists-shelf-"));
    const local = mkdtempSync(join(tmpdir(), "lists-local-"));
    dirs.push(ext, local);
    const shelf = join(ext, "real");
    const mixamoDir = join(local, "motion", "mixamo");
    mkdirSync(shelf, { recursive: true });
    mkdirSync(join(mixamoDir, "_tools"), { recursive: true });

    writeFileSync(join(mixamoDir, "Walk_11111111_inplace.fbx"), "fbx");
    writeFileSync(
      join(mixamoDir, "SOURCES.json"),
      JSON.stringify({
        "Walk_11111111_inplace.fbx": {
          id: "11111111-1111-4111-8111-111111111111",
          title: "Walking",
          inplace: true,
          license: "Adobe Mixamo (royalty-free)",
          url: "https://www.mixamo.com/",
        },
      }),
    );
    writeFileSync(
      join(mixamoDir, "_tools/facts.json"),
      JSON.stringify({
        "Walk_11111111_inplace.fbx": {
          seconds: 1.1,
          moves: "in place",
          speed: 0,
          loops: true,
          pose: false,
          from: "stand",
          to: "stand",
          turn: 0,
        },
      }),
    );
    writeFileSync(
      join(shelf, "catalog.json"),
      JSON.stringify({
        "polyhaven:venice_sunset": {
          id: "polyhaven:venice_sunset",
          name: "Venice Sunset",
          type: "hdri",
          res: "4k",
          categories: ["sunrise-sunset"],
          tags: ["sunset"],
          license: "CC0 1.0",
          url: "https://polyhaven.com/a/venice_sunset",
          files: [],
          MB: 1,
        },
        "polyhaven:Barrel_01": {
          id: "polyhaven:Barrel_01",
          name: "Barrel 01",
          type: "model",
          res: "2k",
          categories: ["props"],
          tags: ["barrel"],
          license: "CC0 1.0",
          url: "https://polyhaven.com/a/Barrel_01",
          files: [],
          MB: 1,
        },
        "ambientcg:AsphaltDamage001": {
          id: "ambientcg:AsphaltDamage001",
          name: "Asphalt Damage 001",
          type: "texture",
          res: "2k",
          categories: ["decal"],
          tags: ["asphalt"],
          license: "CC0 1.0",
          url: "https://ambientcg.com/a/AsphaltDamage001",
          files: [],
          MB: 1,
        },
        "polyhaven:wooden_stool_02": {
          id: "polyhaven:wooden_stool_02",
          name: "Wooden Stool 02",
          type: "model",
          res: "2k",
          categories: ["furniture"],
          tags: ["stool"],
          license: "CC0 1.0",
          url: "https://polyhaven.com/a/wooden_stool_02",
          files: [],
          MB: 1,
        },
      }),
    );

    const cli = join(import.meta.dir, "../real-asset.ts");
    const env = {
      ...process.env,
      MC_VAULT_EXTERNAL: ext,
      MC_VAULT_ROOT: local,
      REAL_ASSET_MEANING: "off",
    };
    const cases: [string[], string][] = [
      [
        ["shelf", "in-place", "--type", "motion", "--json"],
        "mixamo:11111111-1111-4111-8111-111111111111",
      ],
      [["shelf", "sunrise-sunset", "--type", "hdri", "--json"], "polyhaven:venice_sunset"],
      [["shelf", "Barrel_01", "--type", "model", "--json"], "polyhaven:Barrel_01"],
      [["shelf", "AsphaltDamage001", "--type", "texture", "--json"], "ambientcg:AsphaltDamage001"],
      [["shelf", "polyhaven:wooden_stool_02", "--json"], "polyhaven:wooden_stool_02"],
    ];
    for (const [args, expectedId] of cases) {
      const run = Bun.spawnSync(["bun", cli, ...args], { env });
      expect(run.exitCode, run.stderr.toString()).toBe(0);
      const rows = JSON.parse(run.stdout.toString()) as { id: string }[];
      expect(rows[0]?.id).toBe(expectedId);
    }
  });

  test("real-asset shelf matches Mixamo clips by measured facts.turn even when title lacks turn", () => {
    const ext = mkdtempSync(join(tmpdir(), "lists-turn-shelf-"));
    const local = mkdtempSync(join(tmpdir(), "lists-turn-local-"));
    dirs.push(ext, local);
    const mixamoDir = join(local, "motion", "mixamo");
    mkdirSync(join(ext, "real"), { recursive: true });
    mkdirSync(join(mixamoDir, "_tools"), { recursive: true });
    writeFileSync(join(ext, "real", "catalog.json"), "{}");
    writeFileSync(join(mixamoDir, "Changing_Direction_aaaa1111.fbx"), "fbx");
    writeFileSync(join(mixamoDir, "Standing_Idle_bbbb2222.fbx"), "fbx");
    writeFileSync(
      join(mixamoDir, "SOURCES.json"),
      JSON.stringify({
        "Changing_Direction_aaaa1111.fbx": {
          id: "aaaa1111-1111-4111-8111-111111111111",
          title: "Changing Direction In Stand Cover",
          inplace: false,
          license: "Adobe Mixamo (royalty-free)",
          url: "https://www.mixamo.com/",
        },
        "Standing_Idle_bbbb2222.fbx": {
          id: "bbbb2222-2222-4222-8222-222222222222",
          title: "Standing Idle",
          inplace: true,
          license: "Adobe Mixamo (royalty-free)",
          url: "https://www.mixamo.com/",
        },
      }),
    );
    writeFileSync(
      join(mixamoDir, "_tools/facts.json"),
      JSON.stringify({
        "Changing_Direction_aaaa1111.fbx": {
          seconds: 1.4,
          moves: "in place",
          speed: 0,
          loops: false,
          pose: false,
          from: "low",
          to: "low",
          turn: -51,
        },
        "Standing_Idle_bbbb2222.fbx": {
          seconds: 2.0,
          moves: "in place",
          speed: 0,
          loops: true,
          pose: false,
          from: "stand",
          to: "stand",
          turn: 0,
        },
      }),
    );

    const cli = join(import.meta.dir, "../real-asset.ts");
    const env = {
      ...process.env,
      MC_VAULT_EXTERNAL: ext,
      MC_VAULT_ROOT: local,
      REAL_ASSET_MEANING: "off",
    };
    const byTurn = Bun.spawnSync(["bun", cli, "shelf", "turn", "--type", "motion", "--json"], {
      env,
    });
    expect(byTurn.exitCode, byTurn.stderr.toString()).toBe(0);
    const turnRows = JSON.parse(byTurn.stdout.toString()) as { id: string }[];
    expect(turnRows.map((r) => r.id)).toEqual(["mixamo:aaaa1111-1111-4111-8111-111111111111"]);

    const byAngle = Bun.spawnSync(["bun", cli, "shelf", "51", "--type", "motion", "--json"], {
      env,
    });
    expect(byAngle.exitCode, byAngle.stderr.toString()).toBe(0);
    const angleRows = JSON.parse(byAngle.stdout.toString()) as { id: string }[];
    expect(angleRows.map((r) => r.id)).toEqual(["mixamo:aaaa1111-1111-4111-8111-111111111111"]);
  });
});

describe("resolveSearchOptions defaults ambientcg to texture and allows --source mixamo --type motion", () => {
  test("defaults ambientcg without --type to texture while rejecting explicit model or hdri", () => {
    expect(resolveSearchOptions({ source: "ambientcg" })).toEqual({
      source: "ambientcg",
      type: "texture",
    });
    expect(() => resolveSearchOptions({ source: "ambientcg", type: "model" })).toThrow(
      /ambientCG is searched for textures only/,
    );
    expect(() => resolveSearchOptions({ source: "ambientcg", type: "hdri" })).toThrow(
      /ambientCG is searched for textures only/,
    );
  });

  test("allows --source mixamo with or without --type motion and rejects motion for other sources", () => {
    expect(resolveSearchOptions({ source: "mixamo" })).toEqual({
      source: "mixamo",
      type: "motion",
    });
    expect(resolveSearchOptions({ source: "mixamo", type: "motion" })).toEqual({
      source: "mixamo",
      type: "motion",
    });
    expect(() => resolveSearchOptions({ source: "mixamo", type: "model" })).toThrow(/Mixamo/);
    expect(() => resolveSearchOptions({ type: "motion" })).toThrow(/--source mixamo.*shelf/);
    expect(() => resolveSearchOptions({ source: "polyhaven", type: "motion" })).toThrow(
      /--source mixamo.*shelf/,
    );
  });

  test("CLI accepts --source mixamo --type motion past option validation and still rejects invalid pairs", () => {
    const cli = join(import.meta.dir, "../real-asset.ts");
    const badAcg = Bun.spawnSync([
      "bun",
      cli,
      "search",
      "brick",
      "--source",
      "ambientcg",
      "--type",
      "model",
    ]);
    expect(badAcg.exitCode).toBe(2);
    expect(badAcg.stderr.toString()).toMatch(/ambientCG is searched for textures only/);

    const badMotion = Bun.spawnSync(["bun", cli, "search", "walk", "--type", "motion"]);
    expect(badMotion.exitCode).toBe(2);
    expect(badMotion.stderr.toString()).toMatch(/--source mixamo/);

    const mixamoMotion = Bun.spawnSync(
      ["bun", cli, "search", "walk", "--source", "mixamo", "--type", "motion"],
      {
        env: {
          ...process.env,
          REAL_BROWSER_PORT: "1",
          REAL_BROWSER_CHROME: join(tmpdir(), "definitely-no-chrome-binary"),
        },
      },
    );
    expect(mixamoMotion.stderr.toString()).not.toMatch(/--type takes|drop --type/);
  });
});

describe("cli-catalog and HELP stay aligned with real-asset search and facts flags", () => {
  test("cli-catalog preserves --allow-share-alike and --type motion on real-asset search and documents Fab backfill on facts", () => {
    const searchSa = buildCliInvocation({
      commandId: "real-asset",
      subcommandPath: ["search"],
      args: { query: "car" },
      flags: { "--source": "sketchfab", "--allow-share-alike": true },
      cwdMode: "film",
    });
    expect(searchSa.validationErrors).toEqual([]);
    expect(searchSa.argvTokens).toContain("--allow-share-alike");

    const searchMotion = buildCliInvocation({
      commandId: "real-asset",
      subcommandPath: ["search"],
      args: { query: "walk" },
      flags: { "--source": "mixamo", "--type": "motion" },
      cwdMode: "film",
    });
    expect(searchMotion.validationErrors).toEqual([]);
    expect(searchMotion.argvTokens).toEqual([
      "search",
      "walk",
      "--type",
      "motion",
      "--source",
      "mixamo",
    ]);

    const factsCmd = findCliCommand("real-asset")?.subcommands?.find((s) => s.id === "facts");
    expect(factsCmd?.summary).toMatch(/Fab texture/i);
  });

  test("real-asset --help documents search --allow-share-alike, --type motion, Fab facts backfill, and pickPart", () => {
    const cli = join(import.meta.dir, "../real-asset.ts");
    const help = Bun.spawnSync(["bun", cli, "--help"]);
    expect(help.exitCode, help.stderr.toString()).toBe(0);
    const out = help.stdout.toString();
    expect(out).toMatch(/CC0 or CC BY.*--allow-share-alike/s);
    expect(out).toMatch(/--type <t>[\s\S]*mixamo[\s\S]*motion/);
    expect(out).toMatch(/facts[\s\S]*Fab texture/);
    expect(out).toContain("pickPart");
  });
});
