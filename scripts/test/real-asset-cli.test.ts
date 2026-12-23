import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI = join(import.meta.dir, "../real-asset.ts");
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

const runCli = (args: string[], env: Record<string, string | undefined> = {}) => {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) merged[k] = v;
  }
  return Bun.spawnSync(["bun", CLI, ...args], { env: merged });
};

const makeFilm = () => {
  const film = tempDir("ra-film-");
  mkdirSync(join(film, "src"), { recursive: true });
  writeFileSync(join(film, "src/scene.ts"), "");
  return film;
};

describe("real-asset sun with Windows absolute paths", () => {
  test("reads a local HDR file given by its absolute path without mistaking drive letter for a shelf id", () => {
    const res = runCli(["sun", DEMO_SKY, "--json"]);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const data = JSON.parse(res.stdout.toString());
    expect(typeof data.azimuth).toBe("number");
    expect(typeof data.elevation).toBe("number");
    expect(typeof data.hard).toBe("boolean");
  });

  test("still rejects an unknown shelf id", () => {
    const res = runCli(["sun", "polyhaven:not_on_shelf_xyz"]);
    expect(res.exitCode).toBe(2);
    expect(res.stderr.toString()).toContain("is not an HDRI on the shelf");
  });
});

describe("real-asset shelf -n limit and --source filter", () => {
  test("accepts -n above 2000 (up to 10000) and filters by --source", () => {
    const ext = tempDir("ra-shelf-");
    const shelf = join(ext, "real");
    mkdirSync(shelf, { recursive: true });
    writeFileSync(
      join(shelf, "catalog.json"),
      JSON.stringify({
        "polyhaven:barrel_01": {
          id: "polyhaven:barrel_01",
          name: "Barrel 01",
          type: "model",
          res: "2k",
          categories: ["props"],
          tags: ["rock"],
          license: "CC0 1.0",
          author: "Tester",
          url: "https://polyhaven.com/a/barrel_01",
          files: [],
          MB: 1,
        },
        "fab:11111111-1111-4111-8111-111111111111": {
          id: "fab:11111111-1111-4111-8111-111111111111",
          name: "Mossy Rock",
          type: "model",
          res: "2k",
          categories: ["Nature"],
          tags: ["rock"],
          license: "Fab Standard License (Personal tier)",
          author: "Quixel Megascans",
          url: "https://www.fab.com/listings/11111111-1111-4111-8111-111111111111",
          files: [],
          MB: 2,
        },
      }),
    );

    const words = { MC_VAULT_EXTERNAL: ext, REAL_ASSET_MEANING: "off" };
    const bigN = runCli(["shelf", "rock", "-n", "3019", "--json"], words);
    expect(bigN.exitCode, bigN.stderr.toString()).toBe(0);

    const onlyFab = runCli(["shelf", "rock", "--source", "fab", "--json"], words);
    expect(onlyFab.exitCode, onlyFab.stderr.toString()).toBe(0);
    const rows = JSON.parse(onlyFab.stdout.toString());
    expect(rows.map((r: { id: string; match: string }) => [r.id, r.match])).toEqual([
      ["fab:11111111-1111-4111-8111-111111111111", "words"],
    ]);

    const badSource = runCli(["shelf", "--source", "bogus"], { MC_VAULT_EXTERNAL: ext });
    expect(badSource.exitCode).toBe(2);
    expect(badSource.stderr.toString()).toContain("shelf --source takes");
  });
});

describe("real-asset get model layout guidance", () => {
  const setupModelShelf = (
    id: string,
    name: string,
    gltfRel: string,
    gltfDoc: object,
    source: "polyhaven" | "fab",
  ) => {
    const ext = tempDir("ra-layout-");
    const shelf = join(ext, "real");
    const full = join(shelf, gltfRel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, JSON.stringify(gltfDoc));
    const entry =
      source === "polyhaven"
        ? {
            id,
            name,
            type: "model",
            res: "2k",
            categories: ["props"],
            tags: ["prop"],
            license: "CC0 1.0",
            author: "Tester",
            url: `https://polyhaven.com/a/${id.slice("polyhaven:".length)}`,
            files: [gltfRel],
            MB: 0.1,
          }
        : {
            id,
            name,
            type: "model",
            res: "2k",
            categories: ["Props"],
            tags: ["prop"],
            license: "Fab Standard License (Personal tier)",
            author: "Quixel Megascans",
            url: `https://www.fab.com/listings/${id.slice("fab:".length)}`,
            files: [gltfRel],
            MB: 0.1,
          };
    writeFileSync(join(shelf, "catalog.json"), JSON.stringify({ [id]: entry }));
    return { film: makeFilm(), env: { MC_VAULT_EXTERNAL: ext } };
  };

  test("skips non-mesh curves, caps part preview at 12, and keeps whole loadModel for assembled props", () => {
    const nodes: object[] = [
      { name: "flood_lights_cable_a_curve" },
      ...Array.from({ length: 15 }, (_, i) => ({ name: `lamp_${i + 1}`, mesh: 0 })),
    ];
    const { film, env } = setupModelShelf(
      "polyhaven:flood_lights",
      "Flood Lights",
      "polyhaven/flood_lights/flood_lights_2k.gltf",
      {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: nodes.map((_, i) => i) }],
        nodes,
      },
      "polyhaven",
    );
    const res = runCli(["get", "polyhaven:flood_lights", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.next).toContain('await loadModel("models/flood_lights/flood_lights_2k.gltf"');
    expect(report.next).not.toContain("pickPart(");
    const partsNote = report.notes.find((n: string) => n.includes("15 named parts")) ?? "";
    expect(partsNote).not.toContain("flood_lights_cable_a_curve");
    expect(partsNote).toContain("lamp_1");
    expect(partsNote).toContain("lamp_12");
    expect(partsNote).not.toContain("lamp_13");
    expect(partsNote).toContain(
      "and 3 more; bun run real-asset parts models/flood_lights/flood_lights_2k.gltf",
    );
    expect(partsNote).toContain('pickPart(model, "lamp_1")');
  });

  test("notes rigged models and never recommends pickPart or scatterModel in next", () => {
    const { film, env } = setupModelShelf(
      "polyhaven:cannon_01",
      "Cannon 01",
      "polyhaven/cannon_01/cannon_01_2k.gltf",
      {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0, 1, 2] }],
        nodes: [
          { name: "cannon_01_barrel", mesh: 0 },
          { name: "cannon_01_wheel", mesh: 0 },
          { name: "rig_cannon_01" },
        ],
        skins: [{ joints: [2] }],
      },
      "polyhaven",
    );
    const res = runCli(["get", "polyhaven:cannon_01", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.next).toContain('await loadModel("models/cannon_01/cannon_01_2k.gltf"');
    expect(report.next).not.toContain("pickPart");
    expect(report.next).not.toContain("scatterModel");
    expect(report.notes.some((n: string) => /rigged/i.test(n))).toBe(true);
  });

  test("caps _Var stacked variants at 12 and keeps whole loadModel for assembled Fab props", () => {
    const weedsUid = "66666666-6666-4666-8666-666666666666";
    const weedNodes = Array.from({ length: 14 }, (_, i) => ({
      name: `SM_Weed_Var${String.fromCharCode(65 + i)}`,
      mesh: 0,
    }));
    const weeds = setupModelShelf(
      `fab:${weedsUid}`,
      "Curbside Weeds",
      `fab/${weedsUid}/standard/weeds_nonUE.gltf`,
      {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: weedNodes.map((_, i) => i) }],
        nodes: weedNodes,
      },
      "fab",
    );
    const weedRes = runCli(["get", `fab:${weedsUid}`, "--film", weeds.film, "--json"], weeds.env);
    expect(weedRes.exitCode, weedRes.stderr.toString()).toBe(0);
    const weedReport = JSON.parse(weedRes.stdout.toString());
    expect(weedReport.next).toContain('pickPart(pack, "SM_Weed_VarA")');
    expect(weedReport.next).toContain("scatterModel(pack, { variants: true");
    const stackedNote =
      weedReport.notes.find((n: string) => n.includes("14 pieces sit at one spot")) ?? "";
    expect(stackedNote).toContain("SM_Weed_VarL");
    expect(stackedNote).not.toContain("SM_Weed_VarM");
    expect(stackedNote).toContain(
      "and 2 more; bun run real-asset parts models/curbside-weeds/standard/weeds_nonUE.gltf",
    );

    const doorUid = "77777777-7777-4777-8777-777777777777";
    const door = setupModelShelf(
      `fab:${doorUid}`,
      "Painted Wooden Door",
      `fab/${doorUid}/door_tier_2.gltf`,
      {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0, 1, 2] }],
        nodes: [
          { name: "door_LOD0_TIER2_000", mesh: 0 },
          { name: "door_LOD0_TIER2_001", mesh: 1 },
          { name: "door_LOD0_TIER2_002", mesh: 2 },
        ],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 } }] },
          { primitives: [{ attributes: { POSITION: 1 } }] },
          { primitives: [{ attributes: { POSITION: 2 } }] },
        ],
        accessors: [
          { min: [-77, -3, -223], max: [77, 4, 0] },
          { min: [0, -6, -109], max: [74, 1, 109] },
          { min: [-73, -11, -109], max: [1, 5, 109] },
        ],
      },
      "fab",
    );
    const doorRes = runCli(["get", `fab:${doorUid}`, "--film", door.film, "--json"], door.env);
    expect(doorRes.exitCode, doorRes.stderr.toString()).toBe(0);
    const doorReport = JSON.parse(doorRes.stdout.toString());
    expect(doorReport.next).toContain(
      'await loadModel("models/painted-wooden-door/door_tier_2.gltf"',
    );
    expect(doorReport.next).not.toContain("pickPart(");
    expect(doorReport.notes.some((n: string) => n.includes("3 named parts"))).toBe(true);
  });

  test("keeps whole loadModel and notes pickPart / scatterModel on a multi-piece Poly Haven kit", () => {
    const { film, env } = setupModelShelf(
      "polyhaven:rock_set",
      "Rock Set",
      "polyhaven/rock_set/rock_set_2k.gltf",
      {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0, 1] }],
        nodes: [
          { name: "Rock_Large", mesh: 0 },
          { name: "Rock_Small", mesh: 0 },
        ],
      },
      "polyhaven",
    );
    const got = runCli(["get", "polyhaven:rock_set", "--film", film, "--json"], env);
    expect(got.exitCode, got.stderr.toString()).toBe(0);
    const report = JSON.parse(got.stdout.toString());
    expect(report.next).toContain('await loadModel("models/rock_set/rock_set_2k.gltf"');
    expect(report.next).not.toContain("pickPart(");
    const partsNote = report.notes.find((n: string) => n.includes("Rock_Large, Rock_Small")) ?? "";
    expect(partsNote).toContain('pickPart(model, "Rock_Large")');
    expect(partsNote).toContain("scatterModel(model, { variants: true");
  });
});

describe("real-asset get mixamo clip guidance", () => {
  const setupMixamoVault = (
    clips: Record<string, { id: string; title: string; inplace: boolean; facts: object }>,
  ) => {
    const local = tempDir("ra-local-");
    const mixamoDir = join(local, "motion", "mixamo");
    mkdirSync(join(mixamoDir, "_tools"), { recursive: true });
    const sources: Record<string, unknown> = {};
    const facts: Record<string, unknown> = {};
    for (const [file, c] of Object.entries(clips)) {
      writeFileSync(join(mixamoDir, file), "fbx-bytes");
      sources[file] = {
        title: c.title,
        author: "Mixamo",
        url: "https://www.mixamo.com/",
        license: "Adobe Mixamo (royalty-free)",
        licenseUrl: "https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html",
        id: c.id,
        inplace: c.inplace,
      };
      facts[file] = c.facts;
    }
    writeFileSync(join(mixamoDir, "SOURCES.json"), JSON.stringify(sources, null, 2));
    writeFileSync(join(mixamoDir, "_tools", "facts.json"), JSON.stringify(facts, null, 2));
    return local;
  };

  test("prints D / speed leg duration formula for a looping travelling clip", () => {
    const walkId = "11111111-1111-4111-8111-111111111111";
    const local = setupMixamoVault({
      "Walk_11111111.fbx": {
        id: walkId,
        title: "Walking",
        inplace: false,
        facts: {
          seconds: 1.2,
          moves: "forward",
          speed: 1.25,
          loops: true,
          pose: false,
          from: "stand",
          to: "stand",
          turn: 0,
        },
      },
    });
    const film = makeFilm();

    const res = runCli(["get", `mixamo:${walkId}`, "--film", film, "--json"], {
      MC_VAULT_ROOT: local,
    });
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.notes).toContain("clip: 1.2 s, forward 1.25 m/s, loops, stand");
    expect(report.notes.some((n: string) => n.includes("D / 1.25 s"))).toBe(true);
    expect(report.notes.some((n: string) => n.includes("carries about"))).toBe(false);
    expect(report.next).not.toContain("once: true");
  });

  test("prints fixed-carry guidance and omits D / speed for a once travelling clip", () => {
    const twistId = "0f26e52f-b58e-46b3-b67c-af94a4a8f285";
    const local = setupMixamoVault({
      "Female_Walk_Forward_To_Twist_Right_Idle_0f26e52f.fbx": {
        id: twistId,
        title: "Walk Forward To Twist Right Idle",
        inplace: false,
        facts: {
          seconds: 2.97,
          moves: "forward",
          speed: 0.34,
          loops: false,
          pose: false,
          from: "stand",
          to: "stand",
          turn: -65,
        },
      },
    });
    const film = makeFilm();

    const res = runCli(["get", `mixamo:${twistId}`, "--film", film, "--json"], {
      MC_VAULT_ROOT: local,
    });
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.notes).toContain("clip: 2.97 s, forward 0.34 m/s, once, stand, turns -65°");
    expect(report.notes.some((n: string) => n.includes("carries about 1.01 m over 2.97 s"))).toBe(
      true,
    );
    expect(report.notes.some((n: string) => n.includes("D / 0.34"))).toBe(false);
    expect(report.next).toContain("once: true");
  });
});

describe("real-asset --slim nested --dir and credits --used with danceOutroActs", () => {
  test("--slim scopes glTF image scan to the asset folder under nested --dir", () => {
    const ext = tempDir("ra-slim-");
    const shelf = join(ext, "real");
    const film = makeFilm();
    mkdirSync(join(shelf, "polyhaven/crate"), { recursive: true });
    writeFileSync(
      join(shelf, "polyhaven/crate/crate_2k.gltf"),
      '{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[1,1,0]}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":36}],"buffers":[{"uri":"crate.bin","byteLength":36}]}',
    );
    writeFileSync(
      join(shelf, "polyhaven/crate/crate.bin"),
      Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
    );
    writeFileSync(
      join(shelf, "catalog.json"),
      JSON.stringify({
        "polyhaven:crate": {
          id: "polyhaven:crate",
          name: "Crate",
          type: "model",
          res: "2k",
          categories: ["props"],
          tags: ["crate"],
          license: "CC0 1.0",
          author: "Tester",
          url: "https://polyhaven.com/a/crate",
          files: ["polyhaven/crate/crate_2k.gltf", "polyhaven/crate/crate.bin"],
          MB: 1,
        },
      }),
    );
    mkdirSync(join(film, "assets/public/models/props/sibling"), { recursive: true });
    writeFileSync(join(film, "assets/public/models/props/sibling/broken.gltf"), "{not-json");

    const res = runCli(
      ["get", "polyhaven:crate", "--dir", "models/props", "--slim", "--film", film, "--json"],
      { MC_VAULT_EXTERNAL: ext },
    );
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.notes.some((n: string) => n.startsWith("slimmed:"))).toBe(true);
  });

  test("credits --used includes DANCE_OUTRO_CLIPS when src references danceOutroActs or DANCE_OUTRO_CLIPS", () => {
    const film = makeFilm();
    const clip = (title: string) => ({
      title,
      author: "Mixamo",
      url: "https://www.mixamo.com/",
      license: "Adobe Mixamo (royalty-free)",
    });
    mkdirSync(join(film, "assets/public/motion/mixamo"), { recursive: true });
    const clips = {
      "Shaking_It_Off_In_Relief_c9cd8b3a.fbx": clip("Shaking It Off In Relief"),
      "Female_African_Rainbow_Dance_c9c651ae.fbx": clip("Female African Rainbow Dance"),
      "Unused_Clip_12345678.fbx": clip("Unused Clip"),
    };
    for (const f of Object.keys(clips))
      writeFileSync(join(film, "assets/public/motion/mixamo", f), "");
    writeFileSync(join(film, "assets/public/motion/mixamo/SOURCES.json"), JSON.stringify(clips));
    for (const [name, use] of [
      ["danceOutroActs", "await danceOutroActs();"],
      ["DANCE_OUTRO_CLIPS", "console.log(DANCE_OUTRO_CLIPS.relief.id);"],
    ]) {
      writeFileSync(
        join(film, "src/world.ts"),
        `import { ${name} } from "real-actor/dance-outro";\n${use}`,
      );
      const res = runCli(["credits", "--used", "--json", "--film", film]);
      expect(res.exitCode, res.stderr.toString()).toBe(0);
      const titles = JSON.parse(res.stdout.toString()).map((r: { title: string }) => r.title);
      expect(titles).toEqual(["Shaking It Off In Relief", "Female African Rainbow Dance"]);
    }
  });
});

test("get takes as many ids as it is given", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `unity:nope-${i + 1}`);
  const res = runCli(["get", ...ids, "--film", makeFilm()]);
  expect(res.stderr.toString()).toContain("no Unity flipbook nope-40");
});
