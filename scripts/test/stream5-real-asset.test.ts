import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import sharp from "sharp";
import {
  analyzeArmRoughness,
  analyzeNormalOrientation,
  inspectModel,
  inspectSurfaceDir,
} from "../real-asset/check.ts";
import {
  bleedPngBuffer,
  bleedRgba,
  shouldKeepRawForReadback,
  wireModelAlphaFiles,
} from "../real-asset/compress.ts";
import { RESOLUTIONS } from "../real-asset/lists.ts";
import { polyhavenModelAlphaFiles } from "../real-asset/polyhaven.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Stream 5A real-asset upgrades", () => {
  test("RESOLUTIONS includes 16k", () => {
    expect(RESOLUTIONS).toContain("16k");
  });

  test("polyhavenModelAlphaFiles detects alpha textures absent from manifest", () => {
    const files = {
      gltf: {
        "2k": {
          gltf: {
            url: "https://example.test/fern_2k.gltf",
            include: {
              "textures/fern_diff_2k.png": { url: "https://example.test/fern_diff_2k.png" },
            },
          },
        },
      },
      Alpha: {
        "2k": {
          png: { url: "https://example.test/fern_alpha_2k.png", size: 42 },
        },
      },
      extra: {
        "textures/fern_leaf_alpha_4k.png": { url: "https://example.test/fern_leaf_alpha_4k.png" },
      },
    };
    const found = polyhavenModelAlphaFiles(files, "2k", new Set(["textures/fern_diff_2k.png"]));
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.some((entry) => entry.url.includes("alpha"))).toBe(true);
  });

  test("wireModelAlphaFiles wires foliage alpha mask into glTF material", async () => {
    const dir = makeTempDir("s5-alpha-");
    const gltfPath = join(dir, "leaf.gltf");
    const texDir = join(dir, "textures");
    mkdirSync(texDir, { recursive: true });

    const colorPng = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 60, g: 140, b: 40 } },
    })
      .png()
      .toBuffer();
    const alphaRaw = Buffer.alloc(8 * 8 * 3);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const val = x >= 2 && x <= 5 && y >= 2 && y <= 5 ? 255 : 0;
        const off = (y * 8 + x) * 3;
        alphaRaw[off] = val;
        alphaRaw[off + 1] = val;
        alphaRaw[off + 2] = val;
      }
    }
    const alphaPng = await sharp(alphaRaw, { raw: { width: 8, height: 8, channels: 3 } })
      .png()
      .toBuffer();

    const doc = new Document();
    const buf = doc.createBuffer();
    const tex = doc.createTexture("leaf_diff").setImage(colorPng).setMimeType("image/png").setURI("textures/leaf_diff.png");
    const mat = doc
      .createMaterial("leaf_mat")
      .setBaseColorTexture(tex)
      .setAlphaMode("OPAQUE")
      .setDoubleSided(false);
    const pos = doc
      .createAccessor("pos")
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    const prim = doc.createPrimitive().setAttribute("POSITION", pos).setMaterial(mat);
    const mesh = doc.createMesh("leaf").addPrimitive(prim);
    const node = doc.createNode("leaf").setMesh(mesh);
    doc.createScene("Scene").addChild(node);
    await new NodeIO().write(gltfPath, doc);
    writeFileSync(join(texDir, "leaf_alpha_2k.png"), alphaPng);

    const wired = await wireModelAlphaFiles(gltfPath, dir, ["textures/leaf_alpha_2k.png"]);
    expect(wired).toEqual(["leaf_alpha_2k.png"]);

    const checkDoc = await new NodeIO().read(gltfPath);
    const outMat = checkDoc.getRoot().listMaterials()[0]!;
    expect(outMat.getAlphaMode()).toBe("MASK");
    expect(outMat.getAlphaCutoff()).toBe(0.5);
    const baseImg = outMat.getBaseColorTexture()?.getImage();
    expect(baseImg).toBeTruthy();
    const meta = await sharp(baseImg!).metadata();
    expect(meta.hasAlpha).toBe(true);
  });

  test("polyhavenModelAlphaFiles takes the opacity maps of every texture set", () => {
    const map = (name: string) => ({ "1k": { png: { url: `https://example.test/${name}` } } });
    const found = polyhavenModelAlphaFiles(
      { opacity: map("lamp_opacity_1k.png"), glass_opacity: map("lamp_glass_opacity_1k.png") },
      "1k",
    );
    expect(found.map((f) => f.rel)).toEqual([
      "textures/lamp_opacity_1k.png",
      "textures/lamp_glass_opacity_1k.png",
    ]);
  });

  test("wireModelAlphaFiles gives a blended pane its own set's 16-bit map and keeps its colour", async () => {
    const dir = makeTempDir("s5-glass-");
    mkdirSync(join(dir, "textures"), { recursive: true });
    const flat = (r: number, g: number, b: number) =>
      sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g, b } } });
    const map16 = (value: number) => flat(value, value, value).toColourspace("grey16").png().toBuffer();
    const colour = await flat(200, 40, 40)
      .composite([{ input: await flat(40, 200, 40).extract({ left: 0, top: 0, width: 4, height: 8 }).png().toBuffer(), left: 0, top: 0 }])
      .png()
      .toBuffer();
    writeFileSync(join(dir, "textures/lamp_opacity_1k.png"), await map16(255));
    writeFileSync(
      join(dir, "textures/lamp_glass_opacity_1k.png"),
      await flat(255, 255, 255)
        .composite([{ input: await flat(60, 60, 60).extract({ left: 0, top: 0, width: 4, height: 8 }).png().toBuffer(), left: 0, top: 0 }])
        .toColourspace("grey16")
        .png()
        .toBuffer(),
    );

    const doc = new Document();
    const tex = doc.createTexture("c").setImage(colour).setMimeType("image/png").setURI("textures/lamp_glass_diff_1k.png");
    const mat = doc.createMaterial("lamp_glass").setBaseColorTexture(tex).setAlphaMode("BLEND");
    const buf = doc.createBuffer();
    const pos = doc.createAccessor("pos").setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buf);
    const mesh = doc.createMesh("pane").addPrimitive(doc.createPrimitive().setAttribute("POSITION", pos).setMaterial(mat));
    doc.createScene("Scene").addChild(doc.createNode("pane").setMesh(mesh));
    const gltf = join(dir, "lamp.gltf");
    await new NodeIO().write(gltf, doc);

    const wired = await wireModelAlphaFiles(gltf, dir, [
      "textures/lamp_opacity_1k.png",
      "textures/lamp_glass_opacity_1k.png",
    ]);

    expect(wired).toEqual(["lamp_glass_opacity_1k.png"]);
    const out = (await new NodeIO().read(gltf)).getRoot().listMaterials()[0]!;
    expect(out.getAlphaMode()).toBe("BLEND");
    const { data } = await sharp(out.getBaseColorTexture()!.getImage()!).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 4)]).toEqual([40, 200, 40, 60]);
    expect([...data.subarray(7 * 4, 8 * 4)]).toEqual([200, 40, 40, 255]);
  });

  test("analyzeArmRoughness warns on near-zero green roughness and accepts rough ARM", async () => {
    const flatZeroArm = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const warn = await analyzeArmRoughness(flatZeroArm, "textures/bad_arm_2k.png");
    expect(warn.warning?.code).toBe("near-zero-roughness");

    const healthyArm = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 195, b: 0 } },
    })
      .png()
      .toBuffer();
    const ok = await analyzeArmRoughness(healthyArm, "textures/good_arm_2k.png");
    expect(ok.warning).toBeUndefined();
  });

  test("analyzeNormalOrientation passes OpenGL +Y and flags DirectX inverted -Y", async () => {
    const w = 48;
    const h = 48;
    const diffBuf = Buffer.alloc(w * h * 3);
    const glNormBuf = Buffer.alloc(w * h * 3);
    const dxNormBuf = Buffer.alloc(w * h * 3);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const u = ((c + 0.5) / w) * Math.PI * 2;
        const v = ((r + 0.5) / h) * Math.PI * 2;
        const height = 0.5 + 0.25 * Math.sin(u * 2) + 0.25 * Math.sin(v * 2);
        const dHdc = Math.cos(u * 2) * 0.8;
        const dHdr = Math.cos(v * 2) * 0.8;
        const nx = -dHdc;
        const nyGl = dHdr;
        const nz = 1.0;
        const mag = Math.hypot(nx, nyGl, nz);
        const off = (r * w + c) * 3;
        const lum = Math.max(0, Math.min(255, Math.round(height * 255)));
        diffBuf[off] = lum;
        diffBuf[off + 1] = lum;
        diffBuf[off + 2] = lum;
        glNormBuf[off] = Math.round(((nx / mag) * 0.5 + 0.5) * 255);
        glNormBuf[off + 1] = Math.round(((nyGl / mag) * 0.5 + 0.5) * 255);
        glNormBuf[off + 2] = Math.round(((nz / mag) * 0.5 + 0.5) * 255);
        dxNormBuf[off] = glNormBuf[off]!;
        dxNormBuf[off + 1] = Math.round((((-nyGl) / mag) * 0.5 + 0.5) * 255);
        dxNormBuf[off + 2] = glNormBuf[off + 2]!;
      }
    }
    const diffPng = await sharp(diffBuf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const glPng = await sharp(glNormBuf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const dxPng = await sharp(dxNormBuf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();

    const glRes = await analyzeNormalOrientation(glPng, "nor_1k.png", { bytes: diffPng, kind: "disp", channel: 0 });
    expect(glRes.warning).toBeUndefined();
    const dxRes = await analyzeNormalOrientation(dxPng, "nor_test_1k.png", { bytes: diffPng, kind: "disp", channel: 0 });
    expect(dxRes.warning?.code).toBe("directx-normal-y");
  });

  test("inspectSurfaceDir reports ARM near-zero roughness warning in texture directory", async () => {
    const dir = makeTempDir("s5-surf-");
    const armPng = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 2, b: 0 } },
    })
      .png()
      .toBuffer();
    writeFileSync(join(dir, "gravel_arm_1k.png"), armPng);
    const report = await inspectSurfaceDir(dir);
    expect(report.warnings.some((w) => w.code === "near-zero-roughness")).toBe(true);
  });

  test("inspectModel catches ARM near-zero roughness inside GLB", async () => {
    const dir = makeTempDir("s5-glb-check-");
    const glbPath = join(dir, "glossy.glb");
    const armPng = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const doc = new Document();
    const buf = doc.createBuffer();
    const tex = doc.createTexture("arm").setImage(armPng).setMimeType("image/png");
    const mat = doc.createMaterial("m").setMetallicRoughnessTexture(tex).setRoughnessFactor(1);
    const pos = doc
      .createAccessor("pos")
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    doc.createScene("Scene").addChild(
      doc.createNode("n").setMesh(doc.createMesh("m").addPrimitive(doc.createPrimitive().setAttribute("POSITION", pos).setMaterial(mat))),
    );
    await new NodeIO().write(glbPath, doc);
    const report = await inspectModel(glbPath);
    expect(report.warnings.some((w) => w.code === "near-zero-roughness")).toBe(true);
  });

  test("bleedRgba fills transparent border pixels and bleedPngBuffer preserves dimensions", async () => {
    const raw = Buffer.alloc(4 * 4 * 4, 0);
    const center = (1 * 4 + 1) * 4;
    raw[center] = 180;
    raw[center + 1] = 90;
    raw[center + 2] = 45;
    raw[center + 3] = 255;
    const fringe = (1 * 4 + 0) * 4;
    raw[fringe] = 10;
    raw[fringe + 1] = 10;
    raw[fringe + 2] = 10;
    raw[fringe + 3] = 100;
    bleedRgba(raw, 4, 4);
    expect(raw[center]).toBe(180);
    expect(raw[center + 3]).toBe(255);
    expect(raw[fringe]).toBe(180);
    expect(raw[fringe + 3]).toBe(100);
    const neighbor = (1 * 4 + 2) * 4;
    expect(raw[neighbor + 3]).toBe(0);
    expect(raw[neighbor]).toBe(180);
    expect(raw[neighbor + 1]).toBe(90);

    const png = await sharp(raw, { raw: { width: 4, height: 4, channels: 4 } }).png().toBuffer();
    const bled = await bleedPngBuffer(png);
    const meta = await sharp(bled).metadata();
    expect(meta.width).toBe(4);
    expect(meta.height).toBe(4);
  });

  test("shouldKeepRawForReadback matches readback patterns and compress --keep-raw-manifest writes manifest", async () => {
    expect(shouldKeepRawForReadback("height_terrain", ["height", "mask"])).toBe(true);
    expect(shouldKeepRawForReadback("brick_diffuse", ["height", "mask"])).toBe(false);

    const dir = makeTempDir("s5-compress-");
    const inGlb = join(dir, "terrain.glb");
    const outGlb = join(dir, "terrain.compressed.glb");
    const heightRaw = Buffer.alloc(8 * 8 * 4);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const off = (y * 8 + x) * 4;
        const val = (x * 24 + y * 12) & 255;
        heightRaw[off] = val;
        heightRaw[off + 1] = val;
        heightRaw[off + 2] = val;
        heightRaw[off + 3] = 255;
      }
    }
    const heightPng = await sharp(heightRaw, { raw: { width: 8, height: 8, channels: 4 } })
      .png()
      .toBuffer();
    const doc = new Document();
    const buf = doc.createBuffer();
    const tex = doc.createTexture("terrain_height").setImage(heightPng).setMimeType("image/png");
    const mat = doc.createMaterial("mat").setBaseColorTexture(tex);
    const pos = doc
      .createAccessor("pos")
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    const uv = doc
      .createAccessor("uv")
      .setType("VEC2")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
      .setBuffer(buf);
    const scene = doc.createScene("Scene");
    doc.getRoot().setDefaultScene(scene);
    scene.addChild(
      doc.createNode("n").setMesh(
        doc.createMesh("m").addPrimitive(doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(mat)),
      ),
    );
    await new NodeIO().write(inGlb, doc);

    const run = spawnSync("bun", ["run", "scripts/real-asset.ts", "compress", inGlb, outGlb, "--keep-raw-manifest"], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    const manifestPath = `${outGlb}.raw-manifest.json`;
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      output: string;
      textures: Array<{ name: string; rawFile?: string | null; keepRaw: boolean }>;
    };
    expect(manifest.textures.length).toBe(1);
    const rawRel = manifest.textures[0]!.rawFile;
    expect(rawRel).toBeTruthy();
    expect(existsSync(join(dir, rawRel!))).toBe(true);
  });
});
