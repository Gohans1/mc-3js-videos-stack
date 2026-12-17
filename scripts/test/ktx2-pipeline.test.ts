import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";

import { inspectModel, inspectSurfaceDir, parseKtx2Header } from "../real-asset/check.ts";
import { encodeKtx2Fallback } from "../real-asset/compress.ts";

const REAL_ASSET = resolve(import.meta.dir, "../real-asset.ts");
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const temps: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("turnkey KTX2 compression and surface check", () => {
  test("encodeKtx2Fallback produces valid UASTC+Zstd KTX2 bytes with mipmaps and OETF", async () => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 180;
      rgba[i + 1] = 140;
      rgba[i + 2] = 100;
      rgba[i + 3] = 255;
    }
    const srgbKtx = await encodeKtx2Fallback(rgba, 16, 16, true);
    expect(srgbKtx).not.toBeNull();
    expect(Array.from(srgbKtx!.slice(0, 12))).toEqual(KTX2_MAGIC);

    const parsedSrgb = parseKtx2Header(srgbKtx!);
    expect(parsedSrgb).toEqual({
      width: 16,
      height: 16,
      levelCount: 5,
      supercompressionScheme: 2,
      srgb: true,
    });

    const linKtx = await encodeKtx2Fallback(rgba, 16, 16, false);
    expect(linKtx).not.toBeNull();
    const parsedLin = parseKtx2Header(linKtx!);
    expect(parsedLin?.srgb).toBe(false);
  });

  test("real-asset compress --ktx2 encodes GLB textures cleanly with valid KTX2 and clean JSON", async () => {
    const dir = makeTempDir("ktx2-glb-");
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ "meshopt.decoder": MeshoptDecoder });

    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    const uv = doc
      .createAccessor()
      .setType("VEC2")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
      .setBuffer(buf);
    const rawTex = Buffer.alloc(16 * 16 * 3);
    for (let i = 0; i < rawTex.length; i++) rawTex[i] = (i * 37) % 255;
    const pngBytes = await sharp(rawTex, { raw: { width: 16, height: 16, channels: 3 } })
      .png()
      .toBuffer();
    const tex = doc.createTexture("brick_diff").setImage(new Uint8Array(pngBytes)).setMimeType("image/png");
    const mat = doc.createMaterial("brick").setBaseColorTexture(tex);
    const scene = doc.createScene("Scene");
    doc.getRoot().setDefaultScene(scene);
    scene.addChild(
      doc.createNode("tri").setMesh(
        doc.createMesh("tri").addPrimitive(
          doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(mat),
        ),
      ),
    );

    const inGlb = join(dir, "in.glb");
    const outGlb = join(dir, "out.glb");
    await io.write(inGlb, doc);

    const run = spawnSync("bun", [REAL_ASSET, "compress", inGlb, outGlb, "--ktx2", "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(run.status).toBe(0);
    const report = JSON.parse(run.stdout);
    expect(report.ktx2).toBe(true);

    const outDoc = await io.read(outGlb);
    const outTex = outDoc.getRoot().listTextures()[0]!;
    expect(outTex.getMimeType()).toBe("image/ktx2");
    expect(Array.from(outTex.getImage()!.slice(0, 12))).toEqual(KTX2_MAGIC);

    const checked = await inspectModel(outGlb);
    expect(checked.maxTexPx).toBe(16);
  }, 30_000);

  test("pack-surface --ktx2 packs ambientCG ARM, skips Displacement, encodes KTX2, and check reports compressed VRAM", async () => {
    const dir = makeTempDir("ktx2-surface-");
    const makePng = (name: string, r: number, g: number, b: number, size = 16) =>
      sharp({
        create: { width: size, height: size, channels: 3, background: { r, g, b } },
      })
        .png()
        .toFile(join(dir, name));

    await Promise.all([
      makePng("Stone01_Color.png", 160, 150, 140),
      makePng("Stone01_NormalGL.png", 128, 128, 255),
      makePng("Stone01_AmbientOcclusion.png", 210, 210, 210),
      makePng("Stone01_Roughness.png", 180, 180, 180),
      makePng("Stone01_Metalness.png", 0, 0, 0),
      makePng("Stone01_Displacement.png", 128, 128, 128),
    ]);

    const preCheck = await inspectSurfaceDir(dir);
    expect(preCheck.warnings.some((w) => w.code === "unpacked-surface")).toBe(true);
    expect(preCheck.warnings.some((w) => w.code === "unused-displacement")).toBe(true);

    const run = spawnSync("bun", [REAL_ASSET, "pack-surface", dir, "--ktx2", "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(run.status).toBe(0);
    const report = JSON.parse(run.stdout);
    expect(report.ktx2).toBe(true);
    expect(report.surface).toEqual({
      map: "Stone01_diff.ktx2",
      normalMap: "Stone01_nor_gl.ktx2",
      aoMap: "Stone01_arm.ktx2",
      roughnessMap: "Stone01_arm.ktx2",
      metalnessMap: "Stone01_arm.ktx2",
    });
    expect(existsSync(join(dir, "Stone01_disp.ktx2"))).toBe(false);

    const diffMeta = parseKtx2Header(readFileSync(join(dir, "Stone01_diff.ktx2")));
    const norMeta = parseKtx2Header(readFileSync(join(dir, "Stone01_nor_gl.ktx2")));
    const armMeta = parseKtx2Header(readFileSync(join(dir, "Stone01_arm.ktx2")));
    expect(diffMeta?.srgb).toBe(true);
    expect(norMeta?.srgb).toBe(false);
    expect(armMeta?.srgb).toBe(false);

    const postCheck = await inspectSurfaceDir(dir);
    expect(postCheck.maxTexPx).toBe(16);
    expect(postCheck.warnings.some((w) => w.code === "unused-displacement")).toBe(false);
  }, 30_000);

  test("inspectSurfaceDir parses KTX2 VRAM as ~4x smaller than uncompressed 2K JPG/PNG and flags heavy uncompressed surface", async () => {
    const dirRaw = makeTempDir("raw-2k-");
    const bigPng = await sharp({
      create: { width: 2048, height: 2048, channels: 3, background: { r: 120, g: 120, b: 120 } },
    })
      .png()
      .toBuffer();
    writeFileSync(join(dirRaw, "Brick_diff.png"), bigPng);
    writeFileSync(join(dirRaw, "Brick_nor_gl.png"), bigPng);
    writeFileSync(
      join(dirRaw, "surface.json"),
      JSON.stringify({ map: "Brick_diff.png", normalMap: "Brick_nor_gl.png" }),
    );
    const rawCheck = await inspectSurfaceDir(dirRaw);
    expect(rawCheck.maxTexPx).toBe(2048);
    expect(rawCheck.vramMB).toBeGreaterThan(40);
    expect(rawCheck.warnings.some((w) => w.code === "heavy-textures")).toBe(true);

    const comp = spawnSync("bun", [REAL_ASSET, "compress", dirRaw, "--ktx2", "--max-size", "2048", "--max-data-size", "2048", "--json"], {
      cwd: dirRaw,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(comp.status).toBe(0);
    const ktxCheck = await inspectSurfaceDir(dirRaw);
    expect(ktxCheck.maxTexPx).toBe(2048);
    expect(ktxCheck.vramMB).toBeLessThan(12);
    expect(ktxCheck.warnings.some((w) => w.code === "heavy-textures")).toBe(false);

    const recompDir = spawnSync("bun", [REAL_ASSET, "compress", dirRaw, "--ktx2", "--json"], {
      cwd: dirRaw,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(recompDir.status).toBe(0);
    const recompReport = JSON.parse(recompDir.stdout);
    expect(recompReport.surface.map).toBe("Brick_diff.ktx2");
    expect(recompReport.surface.normalMap).toBe("Brick_nor_gl.ktx2");
  }, 60_000);

  test("real-asset compress --ktx2 is idempotent on an already-KTX2 GLB", async () => {
    const dir = makeTempDir("ktx2-recomp-glb-");
    const pngBytes = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 90, g: 140, b: 200, alpha: 255 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 8, height: 8, channels: 4, background: { r: 220, g: 80, b: 60, alpha: 255 } },
          })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();

    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc.createAccessor().setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setType("VEC3").setBuffer(buf);
    const uv = doc.createAccessor().setArray(new Float32Array([0, 0, 1, 0, 0, 1])).setType("VEC2").setBuffer(buf);
    const tex = doc.createTexture("albedo").setImage(new Uint8Array(pngBytes)).setMimeType("image/png");
    const mat = doc.createMaterial("mat").setBaseColorTexture(tex);
    const prim = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(mat);
    const mesh = doc.createMesh("tri").addPrimitive(prim);
    doc.createScene("Scene").addChild(doc.createNode("tri").setMesh(mesh));
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
    const srcGlb = join(dir, "in.glb");
    const outGlb1 = join(dir, "out1.glb");
    const outGlb2 = join(dir, "out2.glb");
    writeFileSync(srcGlb, await io.writeBinary(doc));

    const first = spawnSync("bun", [REAL_ASSET, "compress", srcGlb, outGlb1, "--ktx2", "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(first.status).toBe(0);

    const second = spawnSync("bun", [REAL_ASSET, "compress", outGlb1, outGlb2, "--ktx2", "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(second.status).toBe(0);
    const parsed2 = await io.readBinary(readFileSync(outGlb2));
    expect(parsed2.getRoot().listExtensionsUsed().some((e) => e.extensionName === "KHR_texture_basisu")).toBe(true);
    expect(parsed2.getRoot().listTextures()[0]?.getMimeType()).toBe("image/ktx2");
  }, 30_000);
});
