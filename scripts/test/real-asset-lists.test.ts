import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildCliInvocation, findCliCommand } from "../../packages/live-studio/src/cli-catalog";
import { MC } from "./mc";

test("real-asset CLI accepts --kind as an alias for --type and rejects passing both", () => {
  const ok = Bun.spawnSync([MC, "real-asset", "shelf", "zzznomatch999", "--kind", "motion"], {
    env: { ...process.env, REAL_ASSET_MEANING: "off" },
  });
  expect(ok.exitCode, ok.stderr.toString()).toBe(0);

  const both = Bun.spawnSync([MC, "real-asset", "search", "barrel", "--type", "model", "--kind", "hdri"]);
  expect(both.exitCode).toBe(2);
  expect(both.stderr.toString()).toMatch(/not both/);
});

describe("shelf takes queries as names are written", () => {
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
      const run = Bun.spawnSync([MC, "real-asset", ...args], { env });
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

    const env = {
      ...process.env,
      MC_VAULT_EXTERNAL: ext,
      MC_VAULT_ROOT: local,
      REAL_ASSET_MEANING: "off",
    };
    const byTurn = Bun.spawnSync([MC, "real-asset", "shelf", "turn", "--type", "motion", "--json"], {
      env,
    });
    expect(byTurn.exitCode, byTurn.stderr.toString()).toBe(0);
    const turnRows = JSON.parse(byTurn.stdout.toString()) as { id: string }[];
    expect(turnRows.map((r) => r.id)).toEqual(["mixamo:aaaa1111-1111-4111-8111-111111111111"]);

    const byAngle = Bun.spawnSync([MC, "real-asset", "shelf", "51", "--type", "motion", "--json"], {
      env,
    });
    expect(byAngle.exitCode, byAngle.stderr.toString()).toBe(0);
    const angleRows = JSON.parse(byAngle.stdout.toString()) as { id: string }[];
    expect(angleRows.map((r) => r.id)).toEqual(["mixamo:aaaa1111-1111-4111-8111-111111111111"]);
  });
});

describe("search takes only what a source has", () => {
  test("CLI accepts --source mixamo --type motion past option validation and still rejects invalid pairs", () => {
    const badAcg = Bun.spawnSync([MC, "real-asset",
      "search",
      "brick",
      "--source",
      "ambientcg",
      "--type",
      "model",
    ]);
    expect(badAcg.exitCode).toBe(2);
    expect(badAcg.stderr.toString()).toMatch(/ambientCG is searched for textures only/);

    const badMotion = Bun.spawnSync([MC, "real-asset", "search", "walk", "--type", "motion"]);
    expect(badMotion.exitCode).toBe(2);
    expect(badMotion.stderr.toString()).toMatch(/--source mixamo/);

    const mixamoMotion = Bun.spawnSync(
      [MC, "real-asset", "search", "walk", "--source", "mixamo", "--type", "motion"],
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
    const help = Bun.spawnSync([MC, "real-asset", "--help"]);
    expect(help.exitCode, help.stderr.toString()).toBe(0);
    const out = help.stdout.toString();
    expect(out).toMatch(/CC0 or CC BY.*--allow-share-alike/s);
    expect(out).toMatch(/--type <t>[\s\S]*mixamo[\s\S]*motion/);
    expect(out).toMatch(/facts[\s\S]*Fab texture/);
    expect(out).toContain("pickPart");
  });
});
