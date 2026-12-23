import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";

import {
  DEMO_SKY,
  FAB_UID,
  makeFilm,
  removeDirs,
  setupOfflineShelf,
  tempDir,
} from "./fixtures/offline-shelf";

afterEach(removeDirs);

const CLI = join(import.meta.dir, "../real-asset.ts");
const runCli = (args: string[], env: Record<string, string | undefined> = {}, cwd?: string) => {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) merged[k] = v;
  }
  return Bun.spawnSync(["bun", CLI, ...args], { env: merged, ...(cwd ? { cwd } : {}) });
};

describe("real-asset get serves shelved assets offline", () => {
  test("copies Poly Haven texture with colour variants from shelf", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "polyhaven:fake_leather_02", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.notes.some((n: string) => n.includes("variant: 1..2"))).toBe(true);
    const surface = JSON.parse(
      readFileSync(join(film, "assets/public/textures/fake_leather_02/surface.json"), "utf8"),
    );
    expect(surface.colors).toEqual([
      "fake_leather_02_col_1_2k.jpg",
      "fake_leather_02_col_2_2k.jpg",
    ]);
    expect(surface.roughnessMap).toBe("fake_leather_02_rough_2k.jpg");
    expect(surface.aoMap).toBe("fake_leather_02_ao_2k.jpg");
  });

  test("a scan with no colour map says to pick another and leaves no half-made folder", () => {
    const { film, env } = setupOfflineShelf();
    const catalog = join(env.MC_VAULT_EXTERNAL, "real/catalog.json");
    const entries = JSON.parse(readFileSync(catalog, "utf8"));
    const id = `fab:${FAB_UID}`;
    entries[id].files = [`fab/${FAB_UID}/grass.json`, `fab/${FAB_UID}/Textures/T_g_2K_MR.png`];
    writeFileSync(catalog, JSON.stringify(entries));
    writeFileSync(join(env.MC_VAULT_EXTERNAL, "real", entries[id].files[1]), "mr");
    const res = runCli(["get", id, "--film", film], env);
    expect(res.exitCode).not.toBe(0);
    expect(res.stderr.toString()).toContain("imperfection map");
    const textures = join(film, "assets/public/textures");
    expect(existsSync(textures) ? readdirSync(textures) : []).toEqual([]);
  });

  test("copies Poly Haven model and referenced textures from shelf", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "polyhaven:crate", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    expect(existsSync(join(film, "assets/public/models/crate/crate_2k.gltf"))).toBe(true);
    expect(existsSync(join(film, "assets/public/models/crate/textures/crate_diff_2k.jpg"))).toBe(
      true,
    );
  });

  test("copies Poly Haven HDRI from shelf", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "polyhaven:demo_sky", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    expect(existsSync(join(film, "assets/public/hdri/demo_sky_4k.hdr"))).toBe(true);
  });

  test("a get of mixed kinds names every asset's own loader and path", () => {
    const { film, env } = setupOfflineShelf();
    const catalog = join(env.MC_VAULT_EXTERNAL, "real/catalog.json");
    const entries = JSON.parse(readFileSync(catalog, "utf8"));
    for (const sky of ["day_sky", "night_sky"]) {
      copyFileSync(DEMO_SKY, join(env.MC_VAULT_EXTERNAL, `real/polyhaven/hdri/${sky}_4k.hdr`));
      entries[`polyhaven:${sky}`] = { id: `polyhaven:${sky}`, name: sky, type: "hdri", res: "4k" };
      Object.assign(entries[`polyhaven:${sky}`], { categories: [], tags: [], files: [`polyhaven/hdri/${sky}_4k.hdr`] });
    }
    writeFileSync(catalog, JSON.stringify(entries));
    const ids = ["crate", "day_sky", "night_sky", "fake_leather_02"].map((id) => `polyhaven:${id}`);
    const res = runCli(["get", ...ids, "--film", film], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const out = res.stdout.toString();
    const hints = out.slice(out.indexOf("\nnext"));
    expect(hints).toContain('loadModel("models/crate/crate_2k.gltf"');
    expect(hints).toContain('loadSurface("textures/fake_leather_02/")');
    expect(hints).toContain('"hdri/day_sky_4k.hdr" in the loadSky');
    expect(hints).toContain('"hdri/night_sky_4k.hdr"');
    expect(hints.match(/loadSky/g)).toHaveLength(1);
  });

  test("copies ambientCG decal from shelf with decal surface flags", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "ambientcg:ManholeCover003", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.next).toContain('loadSurface("textures/ManholeCover003/")');
    expect(report.next).not.toContain("repeat: [1, 1]");
    const surface = JSON.parse(
      readFileSync(join(film, "assets/public/textures/ManholeCover003/surface.json"), "utf8"),
    );
    expect(surface.decal).toBe(true);
    expect(surface.tile).toEqual([0.8, 0.8]);
  });

  test("recommends side: THREE.DoubleSide in next hint for ambientCG foliage atlas", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "ambientcg:Foliage001", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const report = JSON.parse(res.stdout.toString());
    expect(report.next).toContain("side: THREE.DoubleSide");
  });

  test("copies Sketchfab GLB from shelf without requiring an API token", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", "sketchfab:abc123", "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const sources = JSON.parse(
      readFileSync(join(film, "assets/public/models/SOURCES.json"), "utf8"),
    );
    expect(sources["rock-pack.glb"]).toMatchObject({
      title: "Rock Pack",
      author: "Artist",
      license: "Creative Commons Attribution",
    });
  });

  test("copies Fab surface from shelf and records its tile size", () => {
    const { film, env } = setupOfflineShelf();
    const res = runCli(["get", `fab:${FAB_UID}`, "--film", film, "--json"], env);
    expect(res.exitCode, res.stderr.toString()).toBe(0);
    const surface = JSON.parse(
      readFileSync(join(film, "assets/public/textures/wild-grass/surface.json"), "utf8"),
    );
    expect(surface.tile).toEqual([2, 2]);
  });
});

const makeHdrWithSunAt = (sunCol: number) => {
  const W = 64,
    H = 32;
  const rgbe = ([r, g, b]: number[]) => {
    const e = Math.floor(Math.log2(Math.max(r!, g!, b!))) + 1;
    const scale = 256 / 2 ** e;
    return [Math.floor(r! * scale), Math.floor(g! * scale), Math.floor(b! * scale), e + 128];
  };
  const sunIdx = 4 * W + sunCol;
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`;
  const pixels = Array.from({ length: W * H }, (_, i) =>
    rgbe(
      i === sunIdx
        ? [500_000, 500_000, 400_000]
        : Math.floor(i / W) < H / 2
          ? [0.6, 1, 2]
          : [0.2, 0.12, 0.05],
    ),
  ).flat();
  return Buffer.concat([Buffer.from(header, "ascii"), Buffer.from(pixels)]);
};

const writeNamedGlb = async (path: string, nodeName: string) => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const prim = doc.createPrimitive().setAttribute(
    "POSITION",
    doc
      .createAccessor()
      .setType("VEC3")
      .setBuffer(buffer)
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
  );
  doc.createScene().addChild(doc.createNode(nodeName).setMesh(doc.createMesh().addPrimitive(prim)));
  await new NodeIO().write(path, doc);
};

describe("real-asset sun and parts resolve relative paths under --film before cwd", () => {
  test("sun demo/sky.hdr --film <filmB> reads filmB even when cwd filmA has a colliding path", () => {
    const filmA = makeFilm();
    const filmB = makeFilm();
    mkdirSync(join(filmA, "assets/public/demo"), { recursive: true });
    mkdirSync(join(filmB, "assets/public/demo"), { recursive: true });
    writeFileSync(join(filmA, "assets/public/demo/sky.hdr"), makeHdrWithSunAt(10));
    writeFileSync(join(filmB, "assets/public/demo/sky.hdr"), makeHdrWithSunAt(50));

    const directB = runCli(["sun", join(filmB, "assets/public/demo/sky.hdr"), "--json"]);
    expect(directB.exitCode, directB.stderr.toString()).toBe(0);
    const expectedSun = JSON.parse(directB.stdout.toString());

    const viaFilm = runCli(["sun", "demo/sky.hdr", "--film", filmB, "--json"], {}, filmA);
    expect(viaFilm.exitCode, viaFilm.stderr.toString()).toBe(0);
    expect(JSON.parse(viaFilm.stdout.toString())).toEqual(expectedSun);
  });

  test("parts demo/barrel.glb --film <filmB> reads filmB even when cwd filmA has a colliding path", async () => {
    const filmA = makeFilm();
    const filmB = makeFilm();
    mkdirSync(join(filmA, "assets/public/demo"), { recursive: true });
    mkdirSync(join(filmB, "assets/public/demo"), { recursive: true });
    await writeNamedGlb(join(filmA, "assets/public/demo/barrel.glb"), "FilmA_Barrel");
    await writeNamedGlb(join(filmB, "assets/public/demo/barrel.glb"), "FilmB_Barrel");

    const viaFilm = runCli(["parts", "demo/barrel.glb", "--film", filmB, "--json"], {}, filmA);
    expect(viaFilm.exitCode, viaFilm.stderr.toString()).toBe(0);
    const model = JSON.parse(viaFilm.stdout.toString());
    expect(model.parts.map((p: { name: string }) => p.name)).toEqual(["FilmB_Barrel"]);
  });

  test("sun and parts fail instead of silently falling back to cwd when --film lacks the file", async () => {
    const filmA = makeFilm();
    const filmB = makeFilm();
    mkdirSync(join(filmA, "assets/public/demo"), { recursive: true });
    writeFileSync(join(filmA, "assets/public/demo/only-a.hdr"), makeHdrWithSunAt(12));
    await writeNamedGlb(join(filmA, "assets/public/demo/only-a.glb"), "OnlyA");

    const sunRes = runCli(["sun", "demo/only-a.hdr", "--film", filmB, "--json"], {}, filmA);
    expect(sunRes.exitCode).toBe(2);
    expect(sunRes.stderr.toString()).toContain("no ");

    const partsRes = runCli(["parts", "demo/only-a.glb", "--film", filmB, "--json"], {}, filmA);
    expect(partsRes.exitCode).toBe(2);
    expect(partsRes.stderr.toString()).toContain("no ");
  });
});

describe("real-asset facts counts actual measurements and search isolates Poly Haven failures", () => {
  const setupFactsVault = (extraCatalog: Record<string, unknown> = {}) => {
    const ext = tempDir("ra-facts-ext-");
    const local = tempDir("ra-facts-local-");
    const uid = "33333333-3333-4333-8333-333333333333";
    mkdirSync(join(local, "motion/mixamo/_tools"), { recursive: true });
    writeFileSync(join(local, "motion/mixamo/SOURCES.json"), "{}");
    writeFileSync(join(local, "motion/mixamo/_tools/facts.json"), "{}");
    mkdirSync(join(ext, "real/fab", uid), { recursive: true });
    writeFileSync(join(ext, "real/fab", uid, "broken.json"), "{not-json");
    writeFileSync(
      join(ext, "real/catalog.json"),
      JSON.stringify({
        ...extraCatalog,
        [`fab:${uid}`]: {
          id: `fab:${uid}`,
          name: "Broken Surface",
          type: "texture",
          res: "2k",
          categories: ["Ground"],
          tags: ["dirt"],
          license: "Fab Standard License (Personal tier)",
          author: "Quixel Megascans",
          url: `https://www.fab.com/listings/${uid}`,
          files: [`fab/${uid}/broken.json`],
          MB: 1,
        },
      }),
    );
    return { ext, uid, env: { MC_VAULT_EXTERNAL: ext, MC_VAULT_ROOT: local } };
  };

  test("facts reports measured=0 (not negative) when only a corrupt Fab metadata JSON fails", () => {
    const { uid, env } = setupFactsVault();
    const res = runCli(["facts", "--json"], env);
    expect(res.exitCode).toBe(1);
    const out = JSON.parse(res.stdout.toString());
    expect(out.measured).toBe(0);
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0]).toContain(`fab:${uid}`);
  });

  test("facts keeps successful sky measurements in measured even when a Fab metadata JSON fails", () => {
    const { ext, env } = setupFactsVault({
      "polyhaven:sky": {
        id: "polyhaven:sky",
        name: "Sky",
        type: "hdri",
        res: "4k",
        categories: ["outdoor"],
        tags: ["sky"],
        license: "CC0 1.0",
        author: "Tester",
        url: "https://polyhaven.com/a/sky",
        files: ["polyhaven/hdri/sky_4k.hdr"],
        MB: 1,
      },
    });
    mkdirSync(join(ext, "real/polyhaven/hdri"), { recursive: true });
    writeFileSync(join(ext, "real/polyhaven/hdri/sky_4k.hdr"), makeHdrWithSunAt(20));

    const res = runCli(["facts", "--json"], env);
    expect(res.exitCode).toBe(1);
    const out = JSON.parse(res.stdout.toString());
    expect(out.measured).toBe(1);
    expect(out.failed).toHaveLength(1);
  });

  test("search warns and continues on Poly Haven failure for --source all, but fails for --source polyhaven", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("bad upstream", { status: 400, statusText: "Bad Request" }),
    });
    const env = { ...process.env, POLYHAVEN_API_BASE: server.url.toString().replace(/\/$/, "") };
    const run = async (args: string[]) => {
      const p = Bun.spawn(["bun", CLI, ...args], { env, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([
        new Response(p.stdout).text(),
        new Response(p.stderr).text(),
        p.exited,
      ]);
      return { code, out, err };
    };
    try {
      const a = await run(["search", "sky", "--type", "hdri", "--source", "all", "--json"]);
      expect(a.code, a.err).toBe(0);
      expect(a.err).toContain("Poly Haven left out:");
      expect(JSON.parse(a.out)).toEqual([]);

      const p = await run(["search", "sky", "--type", "hdri", "--source", "polyhaven"]);
      expect(p.code).toBe(2);
      expect(p.err).toContain("400");
    } finally {
      server.stop(true);
    }
  });
});
