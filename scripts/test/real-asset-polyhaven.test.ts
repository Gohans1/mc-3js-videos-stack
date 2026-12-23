import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

import { polyhavenTextureFile, textureMaps } from "../real-asset/polyhaven";
import { surfaceOf } from "../real-asset/surface";

const offer = { "1k": {}, "2k": {} };

describe("textureMaps names the Poly Haven texture maps to fetch", () => {
  test("a plain texture fetches its diffuse, OpenGL normal, ARM and displacement", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      nor_dx: offer,
      arm: offer,
      Displacement: offer,
    });
    expect(maps).toEqual({ diff: "Diffuse", nor_gl: "nor_gl", arm: "arm", disp: "Displacement" });
  });

  test("a texture sold in colour variants keeps every variant instead of failing", () => {
    const maps = textureMaps({
      col_1: offer,
      col_2: offer,
      col_03: offer,
      nor_gl: offer,
      arm: offer,
    });
    expect(maps).toEqual({
      col_1: "col_1",
      col_2: "col_2",
      col_03: "col_03",
      nor_gl: "nor_gl",
      arm: "arm",
    });
  });

  test.each([
    ["coll1", "coll2"],
    ["col1", "col2"],
  ])("variants spelt %s and %s land as colour variants 1 and 2 for loadSurface", (one, two) => {
    const maps = textureMaps({ [one]: offer, [two]: offer, arm: offer, Rough: offer });
    const files = Object.keys(maps).map((name) => `leather_${name}_1k.jpg`);
    expect(surfaceOf(files).colors).toEqual(["leather_col_1_1k.jpg", "leather_col_2_1k.jpg"]);
    expect(Object.values(maps)).toEqual([one, two, "arm"]);
  });

  test("a texture without arm falls back to Rough and AO", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      nor_dx: offer,
      me_arm: offer,
      AO: offer,
      Rough: offer,
      Displacement: offer,
    });
    expect(maps).toEqual({
      diff: "Diffuse",
      nor_gl: "nor_gl",
      disp: "Displacement",
      rough: "Rough",
      ao: "AO",
    });
  });

  test("a texture with arm ignores separate Rough and AO", () => {
    const maps = textureMaps({
      Diffuse: offer,
      nor_gl: offer,
      arm: offer,
      Rough: offer,
      AO: offer,
    });
    expect(maps).toEqual({ diff: "Diffuse", nor_gl: "nor_gl", arm: "arm" });
  });

  test("a texture with no colour map at all is refused by name", () => {
    expect(() => textureMaps({ nor_gl: offer })).toThrow(/colour.*nor_gl/);
  });
});

describe("polyhavenTextureFile normalizes shelf filenames for surfaceOf", () => {
  test.each([
    ["forest_leaves_02_diffuse_2k.jpg", "forest_leaves_02", "leaves", "leaves_diff_2k.jpg"],
    ["brown_leather_albedo_2k.jpg", "brown_leather", "leather", "leather_diff_2k.jpg"],
    ["rocks_ground_02_col_2k.jpg", "rocks_ground_02", "rocks", "rocks_diff_2k.jpg"],
    ["rocks_ground_02_height_2k.jpg", "rocks_ground_02", "rocks", "rocks_disp_2k.jpg"],
    ["brick_wall_001_displacement_2k.jpg", "brick_wall_001", "brick", "brick_disp_2k.jpg"],
    [
      "leather_red_02_coll1_2k.jpg",
      "leather_red_02",
      "leather_red_02",
      "leather_red_02_col_1_2k.jpg",
    ],
    ["book_pattern_col2_2k.jpg", "book_pattern", "book", "book_col_2_2k.jpg"],
    ["gravel_concrete_nor_gl_2k.jpg", "gravel_concrete", "gravel", "gravel_nor_gl_2k.jpg"],
    ["gravel_concrete_rough_2k.jpg", "gravel_concrete", "gravel", "gravel_rough_2k.jpg"],
    ["gravel_concrete_ao_2k.jpg", "gravel_concrete", "gravel", "gravel_ao_2k.jpg"],
  ])("%s -> %s", (shelfFile, id, name, expected) => {
    expect(polyhavenTextureFile(`polyhaven/file/${shelfFile}`, id, name)).toBe(expected);
  });
});

test("get fetches again a shelved blended model that was stocked before its opacity map", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ph-glass-"));
  mkdirSync(join(dir, "film/src"), { recursive: true });
  writeFileSync(join(dir, "film/package.json"), "{}");
  writeFileSync(join(dir, "film/src/scene.ts"), "");
  const flat = (v: number) =>
    sharp({ create: { width: 4, height: 4, channels: 3, background: { r: v, g: v, b: v } } })
      .png()
      .toBuffer();
  const gltf = {
    asset: { version: "2.0" },
    images: [{ uri: "textures/lamp_diff_1k.png" }],
    textures: [{ source: 0 }],
    materials: [
      { name: "lamp_glass", alphaMode: "BLEND", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
    ],
  };
  const served: Record<string, Uint8Array | string> = {
    "/dl/lamp_1k.gltf": JSON.stringify(gltf),
    "/dl/lamp_diff_1k.png": await flat(200),
    "/dl/lamp_opacity_1k.png": await flat(60),
  };
  let offersOpacity = false;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const url = (name: string) => ({ url: new URL(`/dl/${name}`, request.url).href, size: served[`/dl/${name}`]!.length });
      if (path === "/info/cannon_01") return Response.json({ name: "Lamp", type: 2, authors: {}, dimensions: [100, 100, 100] });
      if (path === "/files/cannon_01")
        return Response.json({
          gltf: { "1k": { gltf: { ...url("lamp_1k.gltf"), include: { "textures/lamp_diff_1k.png": url("lamp_diff_1k.png") } } } },
          ...(offersOpacity && { opacity: { "1k": { png: url("lamp_opacity_1k.png") } } }),
        });
      return path in served ? new Response(served[path]) : new Response("", { status: 404 });
    },
  });
  const env = { ...process.env, POLYHAVEN_API_BASE: server.url.href.replace(/\/$/, ""), MC_VAULT_EXTERNAL: join(dir, "shelf") };
  mkdirSync(env.MC_VAULT_EXTERNAL);
  const get = async () => {
    const p = Bun.spawn(
      ["bun", join(import.meta.dir, "../real-asset.ts"), "get", "polyhaven:cannon_01", "--film", join(dir, "film"), "--res", "1k"],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect(code, out + err).toBe(0);
  };
  const alpha = async () => {
    const folder = join(dir, "film/assets/public/models/cannon_01");
    const uri = JSON.parse(readFileSync(join(folder, "lamp_1k.gltf"), "utf8")).images[0].uri;
    return (await sharp(readFileSync(join(folder, uri))).stats()).channels[3]?.min;
  };
  try {
    await get();
    expect(await alpha()).toBeUndefined();

    offersOpacity = true;
    await get();
    expect(await alpha()).toBe(60);

    server.stop(true);
    await get();
    expect(await alpha()).toBe(60);
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
