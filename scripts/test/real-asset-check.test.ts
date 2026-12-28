import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  KHRMaterialsPBRSpecularGlossiness,
  KHRMaterialsUnlit,
} from "@gltf-transform/extensions";
import sharp from "sharp";

import { checkModel, inspectModel } from "../real-asset/check";
import { MC } from "./mc";

const ROOT = resolve(import.meta.dir, "../..");
const temps: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "real-asset-check-test-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

async function makePng(width: number, height: number, rgb: [number, number, number]) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: rgb[0], g: rgb[1], b: rgb[2], alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

function addBoxMesh(
  doc: Document,
  name: string,
  min: [number, number, number],
  max: [number, number, number],
  mat: ReturnType<Document["createMaterial"]>,
  gridDivs = 1,
) {
  const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const addQuad = (
    p0: number[],
    p1: number[],
    p2: number[],
    p3: number[],
    n: number[],
    divs: number,
  ) => {
    const base = positions.length / 3;
    for (let iy = 0; iy <= divs; iy++) {
      const v = iy / divs;
      for (let ix = 0; ix <= divs; ix++) {
        const u = ix / divs;
        for (let k = 0; k < 3; k++) {
          const top = p0[k]! * (1 - u) + p1[k]! * u;
          const bot = p3[k]! * (1 - u) + p2[k]! * u;
          positions.push(top * (1 - v) + bot * v);
        }
        normals.push(n[0]!, n[1]!, n[2]!);
        uvs.push(u, v);
      }
    }
    const stride = divs + 1;
    for (let iy = 0; iy < divs; iy++) {
      for (let ix = 0; ix < divs; ix++) {
        const a = base + iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  };
  addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], gridDivs);
  addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 1);
  addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 1);
  const posAcc = doc
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array(positions))
    .setBuffer(buf);
  const normAcc = doc
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array(normals))
    .setBuffer(buf);
  const uvAcc = doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buf);
  const idxAcc = doc
    .createAccessor()
    .setType("SCALAR")
    .setArray(new Uint32Array(indices))
    .setBuffer(buf);
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", posAcc)
    .setAttribute("NORMAL", normAcc)
    .setAttribute("TEXCOORD_0", uvAcc)
    .setIndices(idxAcc)
    .setMaterial(mat);
  const mesh = doc.createMesh(name).addPrimitive(prim);
  return doc.createNode(name).setMesh(mesh);
}

const checkText = (model: string) =>
  Bun.spawnSync([MC, "real-asset", "check", model, "--no-render"]).stdout.toString();

async function writeGlb(doc: Document, path: string) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  await io.write(path, doc);
}

describe("inspectModel structural checks", () => {
  test("passes a grounded, textured, real-scale prop with zero warnings", async () => {
    const dir = makeTemp();
    const path = join(dir, "oil_barrel.glb");
    const doc = new Document();
    const tex = doc
      .createTexture("diff")
      .setMimeType("image/png")
      .setImage(await makePng(256, 256, [120, 80, 60]));
    const mat = doc.createMaterial("PaintedSteel").setBaseColorTexture(tex).setRoughnessFactor(0.6);
    const node = addBoxMesh(doc, "Barrel", [-0.3, 0, -0.3], [0.3, 0.9, 0.3], mat);
    doc.createScene("Scene").addChild(node);
    await writeGlb(doc, path);

    const report = await inspectModel(path);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(report.size).toEqual([0.6, 0.9, 0.6]);
    expect(report.triangles).toBe(6);
    expect(report.maxTexPx).toBe(256);
    expect(report.layout).toBe("single");
    expect(checkText(path)).toContain("0.6 x 0.9 x 0.6 m");
  });

  test("flags floating off-center pivot, untextured white clay, and absurd chair height", async () => {
    const dir = makeTemp();
    const path = join(dir, "wooden_chair.glb");
    const doc = new Document();
    const mat = doc
      .createMaterial("BlankClay")
      .setBaseColorFactor([1, 1, 1, 1])
      .setRoughnessFactor(0.8);
    const node = addBoxMesh(doc, "Chair", [8, 2.5, 0], [28, 40.5, 20], mat);
    doc.createScene("Scene").addChild(node);
    await writeGlb(doc, path);

    const report = await inspectModel(path);
    const codes = report.warnings.map((w) => w.code);
    expect(codes).toContain("off-ground");
    expect(codes).toContain("off-center");
    expect(codes).toContain("untextured-white");
    expect(codes).toContain("name-scale-mismatch");
    expect(codes).toContain("huge-scale");
    expect(checkText(path)).toContain("standModel");
  });

  test.each([
    ["a colour map without alpha", 3, 1, 1],
    ["a colour map with alpha", 4, 0.11, 0],
  ])("a blended glass pane with %s", async (_name, channels, alpha, expected) => {
    const path = join(makeTemp(), "photo_frame.glb");
    const doc = new Document();
    const image = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: channels as 3 | 4,
        background: { r: 200, g: 210, b: 220, alpha },
      },
    })
      .png()
      .toBuffer();
    const mat = doc
      .createMaterial("photo_frame_glass")
      .setBaseColorTexture(doc.createTexture("pane").setMimeType("image/png").setImage(image))
      .setAlphaMode("BLEND")
      .setRoughnessFactor(0.6);
    doc.createScene("Scene").addChild(addBoxMesh(doc, "Pane", [-0.1, 0, -0.01], [0.1, 0.3, 0.01], mat));
    await writeGlb(doc, path);

    const report = await inspectModel(path);
    expect(report.warnings.filter((w) => w.code === "solid-glass")).toHaveLength(expected);
  });

  test("flags spec/gloss error, unlit warning, and oversized 4k textures", async () => {
    const dir = makeTemp();
    const specPath = join(dir, "spec_prop.glb");
    const doc = new Document();
    const specExt = doc.createExtension(KHRMaterialsPBRSpecularGlossiness);
    const tex = doc
      .createTexture("big")
      .setMimeType("image/png")
      .setImage(await makePng(4096, 4096, [80, 90, 100]));
    const mat = doc
      .createMaterial("OldSpec")
      .setBaseColorTexture(tex)
      .setExtension("KHR_materials_pbrSpecularGlossiness", specExt.createPBRSpecularGlossiness());
    doc.createScene("Scene").addChild(addBoxMesh(doc, "Prop", [-0.5, 0, -0.5], [0.5, 1, 0.5], mat));
    await writeGlb(doc, specPath);

    const specReport = await inspectModel(specPath);
    expect(specReport.ok).toBe(false);
    expect(specReport.warnings.some((w) => w.code === "spec-gloss" && w.severity === "error")).toBe(
      true,
    );
    expect(specReport.warnings.some((w) => w.code === "heavy-textures")).toBe(true);
    expect(specReport.maxTexPx).toBe(4096);

    const unlitPath = join(dir, "neon_sign.glb");
    const doc2 = new Document();
    const unlitExt = doc2.createExtension(KHRMaterialsUnlit);
    const tex2 = doc2
      .createTexture("c")
      .setMimeType("image/png")
      .setImage(await makePng(64, 64, [200, 40, 40]));
    const mat2 = doc2
      .createMaterial("UnlitMat")
      .setBaseColorTexture(tex2)
      .setExtension("KHR_materials_unlit", unlitExt.createUnlit());
    doc2
      .createScene("Scene")
      .addChild(addBoxMesh(doc2, "Sign", [-0.5, 0, -0.1], [0.5, 0.5, 0.1], mat2));
    await writeGlb(doc2, unlitPath);

    const unlitReport = await inspectModel(unlitPath);
    expect(unlitReport.warnings.some((w) => w.code === "unlit")).toBe(true);
  });

  test("flags stacked _Var variant kits, high-poly meshes, and missing external glTF URIs", async () => {
    const dir = makeTemp();
    const kitPath = join(dir, "fern_kit.glb");
    const doc = new Document();
    const tex = doc
      .createTexture("leaf")
      .setMimeType("image/png")
      .setImage(await makePng(64, 64, [40, 120, 40]));
    const mat = doc.createMaterial("Leaf").setBaseColorTexture(tex).setRoughnessFactor(0.8);
    const scene = doc.createScene("Scene");
    scene.addChild(addBoxMesh(doc, "Fern_Var1", [-0.2, 0, -0.2], [0.2, 0.4, 0.2], mat, 280));
    scene.addChild(addBoxMesh(doc, "Fern_Var2", [-0.2, 0, -0.2], [0.2, 0.4, 0.2], mat, 1));
    await writeGlb(doc, kitPath);

    const kitReport = await inspectModel(kitPath);
    expect(kitReport.layout).toBe("variants");
    expect(kitReport.triangles).toBeGreaterThan(150_000);
    expect(kitReport.warnings.some((w) => w.code === "multi-piece-kit")).toBe(true);
    expect(kitReport.warnings.some((w) => w.code === "high-poly")).toBe(true);

    const brokenGltf = join(dir, "broken.gltf");
    writeFileSync(
      brokenGltf,
      JSON.stringify({
        asset: { version: "2.0" },
        buffers: [{ uri: "missing.bin", byteLength: 12 }],
        images: [{ uri: "textures/missing.png" }],
      }),
    );
    const missingReport = await inspectModel(brokenGltf);
    expect(missingReport.ok).toBe(false);
    expect(
      missingReport.warnings.some((w) => w.code === "missing-file" && w.severity === "error"),
    ).toBe(true);
  });

  test("flags empty geometry and tiny millimetre exports", async () => {
    const dir = makeTemp();
    const emptyPath = join(dir, "empty.glb");
    const emptyDoc = new Document();
    emptyDoc.createScene("Scene");
    await writeGlb(emptyDoc, emptyPath);

    const emptyReport = await inspectModel(emptyPath);
    expect(emptyReport.ok).toBe(false);
    expect(emptyReport.warnings.some((w) => w.code === "empty" && w.severity === "error")).toBe(
      true,
    );

    const tinyPath = join(dir, "tiny_crate.glb");
    const tinyDoc = new Document();
    const tex = tinyDoc
      .createTexture("wood")
      .setMimeType("image/png")
      .setImage(await makePng(64, 64, [130, 90, 50]));
    const mat = tinyDoc.createMaterial("Wood").setBaseColorTexture(tex);
    tinyDoc
      .createScene("Scene")
      .addChild(addBoxMesh(tinyDoc, "Crate", [-0.004, 0, -0.004], [0.004, 0.008, 0.004], mat));
    await writeGlb(tinyDoc, tinyPath);

    const tinyReport = await inspectModel(tinyPath);
    expect(tinyReport.warnings.some((w) => w.code === "tiny-scale")).toBe(true);
  });
});

describe("real-asset check CLI end-to-end", () => {
  test("renders a 6-panel studio contact sheet JPG and prints JSON diagnostics", async () => {
    const dir = makeTemp();
    const outSheet = join(dir, "barrel-check.jpg");
    const run = Bun.spawnSync(
      [MC, "real-asset",
        "check",
        "demo/barrel.glb",
        "--film",
        join(ROOT, "templates/real-film"),
        "--out",
        outSheet,
        "--json",
      ],
      { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
    );
    expect(run.exitCode).toBe(0);
    const parsed = JSON.parse(run.stdout.toString());
    expect(parsed.ok).toBe(true);
    expect(parsed.sheet).toBe(outSheet);
    expect(parsed.triangles).toBeGreaterThan(100);
    expect(existsSync(outSheet)).toBe(true);

    const meta = await sharp(outSheet).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1536);
    expect(meta.height).toBeGreaterThan(1000);
    const stats = await sharp(outSheet).stats();
    expect(stats.channels[0]!.stdev).toBeGreaterThan(10);
  }, 60_000);

  test("--no-render runs structural checks without launching Chrome", () => {
    const dir = makeTemp();
    const filmDir = join(dir, "film");
    mkdirSync(join(filmDir, "assets/public/demo"), { recursive: true });
    const barrelSrc = join(ROOT, "templates/real-film/assets/public/demo/barrel.glb");
    const run = Bun.spawnSync(
      [MC, "real-asset", "check", barrelSrc, "--no-render", "--json"],
      { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
    );
    expect(run.exitCode).toBe(0);
    const parsed = JSON.parse(run.stdout.toString());
    expect(parsed.ok).toBe(true);
    expect(parsed.sheet).toBeNull();
    expect(parsed.size).toHaveLength(3);
  });

  test("renders a glTF inside a subfolder that references ../ buffer and texture files", async () => {
    const dir = makeTemp();
    const sub = join(dir, "standard");
    mkdirSync(sub, { recursive: true });
    const doc = new Document();
    const tex = doc
      .createTexture("leaf")
      .setMimeType("image/png")
      .setURI("../leaf.png")
      .setImage(await makePng(64, 64, [40, 140, 60]));
    const mat = doc.createMaterial("Leaf").setBaseColorTexture(tex).setRoughnessFactor(0.8);
    doc
      .createScene("Scene")
      .addChild(addBoxMesh(doc, "Leaf", [-0.3, 0, -0.3], [0.3, 0.8, 0.3], mat));
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const gltfPath = join(sub, "plant_nonUE.gltf");
    const { json: gltfJson, resources } = await io.writeJSON(doc, { basename: "plant" });
    gltfJson.buffers![0]!.uri = "../plant.bin";
    writeFileSync(gltfPath, JSON.stringify(gltfJson));
    writeFileSync(join(dir, "plant.bin"), resources["plant.bin"]!);
    writeFileSync(join(dir, "leaf.png"), resources["../leaf.png"]!);

    const outSheet = join(dir, "plant-check.jpg");
    const report = await checkModel(gltfPath, { out: outSheet });
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(report.sheet).toBe(outSheet);
    expect(existsSync(outSheet)).toBe(true);
  }, 60_000);
});
