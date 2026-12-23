import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsPBRSpecularGlossiness } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";

import { glbBounds, slimModel, toMetalRough } from "../real-asset/glb";

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder });

async function glb(specGloss: boolean) {
  const doc = new Document();
  doc.createBuffer();
  const material = doc.createMaterial("paint").setBaseColorFactor([0.8, 0.1, 0.1, 1]);
  if (specGloss) {
    const ext = doc.createExtension(KHRMaterialsPBRSpecularGlossiness);
    material.setExtension(
      "KHR_materials_pbrSpecularGlossiness",
      ext.createPBRSpecularGlossiness().setDiffuseFactor([0.8, 0.1, 0.1, 1]),
    );
  }
  const position = doc
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
  const prim = doc.createPrimitive().setAttribute("POSITION", position).setMaterial(material);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  const path = join(makeTempDir("glb-"), "model.glb");
  await io.write(path, doc);
  return path;
}

const extensionsOf = async (path: string) =>
  (await io.read(path))
    .getRoot()
    .listExtensionsUsed()
    .map((e) => e.extensionName);

describe("toMetalRough rewrites spec/gloss materials three.js no longer draws", () => {
  test("a spec/gloss GLB comes back metal/rough and says it changed", async () => {
    const path = await glb(true);
    expect(await toMetalRough(path)).toBe(true);
    expect(await extensionsOf(path)).not.toContain("KHR_materials_pbrSpecularGlossiness");
  });

  test("a metal/rough GLB is left as it is", async () => {
    const path = await glb(false);
    expect(await toMetalRough(path)).toBe(false);
  });
});

async function flatGrid(cells: number, bump = 0) {
  const doc = new Document();
  doc.createBuffer();
  const xyz: number[] = [];
  const tris: number[] = [];
  for (let z = 0; z <= cells; z++)
    for (let x = 0; x <= cells; x++) xyz.push(x / cells, bump * Math.sin(x / 3) * Math.sin(z / 3), z / cells);
  for (let z = 0; z < cells; z++)
    for (let x = 0; x < cells; x++) {
      const a = z * (cells + 1) + x;
      tris.push(a, a + cells + 1, a + 1, a + 1, a + cells + 1, a + cells + 2);
    }
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(xyz)))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(tris)));
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  const path = join(makeTempDir("glb-"), "grid.glb");
  await io.write(path, doc);
  return path;
}

describe("slimModel makes a heavy download light enough to render", () => {
  test("a dense flat grid keeps its shape in far fewer triangles, meshopt-compressed", async () => {
    const path = await flatGrid(100);
    const slim = await slimModel(path);
    expect(slim.facesBefore).toBe(20_000);
    expect(slim.facesAfter).toBeLessThan(100);
    expect(slim.bytesAfter).toBeLessThan(slim.bytesBefore);
    expect(await extensionsOf(path)).toContain("EXT_meshopt_compression");
  });
});

const compress = (...args: string[]) =>
  spawnSync("bun", [join(import.meta.dir, "../real-asset.ts"), "compress", ...args, "--json"], {
    encoding: "utf8",
    timeout: 60_000,
  });

describe("compress --triangles cuts a model to a budget", () => {
  test("refuses to cut triangles over the only copy of a model", async () => {
    const source = await flatGrid(10);
    const before = readFileSync(source);
    const outputs = [[], [source]];
    if (process.platform === "win32") outputs.push([source.replace(/grid\.glb$/, "GRID.glb")]);
    for (const output of outputs) {
      expect(compress(source, ...output, "--triangles", "50").status).not.toBe(0);
      expect(readFileSync(source).equals(before)).toBe(true);
    }
  }, 60_000);

  test("a model already meshopt-quantized still reaches the asked triangle count", async () => {
    const source = await flatGrid(100, 0.05);
    const packed = source.replace("grid.glb", "packed.glb");
    const lod = source.replace("grid.glb", "lod.glb");
    expect(compress(source, packed).status).toBe(0);
    const cut = compress(packed, lod, "--triangles", "500");
    expect(cut.status).toBe(0);
    const report = JSON.parse(cut.stdout);
    expect(report.facesBefore).toBe(20_000);
    expect(report.facesAfter).toBeLessThanOrEqual(600);
    expect(report.facesAfter).toBeGreaterThan(250);
  }, 120_000);
});

async function texturedGltf(folder: string, name: string) {
  const doc = new Document();
  doc.createBuffer();
  const speckled = Uint8Array.from({ length: 4 * 4 * 3 }, (_, i) => (i * 37) % 256);
  const png = await sharp(speckled, { raw: { width: 4, height: 4, channels: 3 } })
    .png()
    .toBuffer();
  const color = doc.createTexture("color").setImage(png).setMimeType("image/png").setURI("T_B.png");
  const prim = doc
    .createPrimitive()
    .setAttribute(
      "POSITION",
      doc
        .createAccessor()
        .setType("VEC3")
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
    )
    .setMaterial(doc.createMaterial("scan").setBaseColorTexture(color));
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  const path = join(folder, name);
  await io.write(path, doc);
  return path;
}

describe("compress reports the size of the whole model", () => {
  test("a .gltf counts its buffer and textures, not only the json", async () => {
    const folder = makeTempDir("gltf-size-");
    const source = await texturedGltf(folder, "scan.gltf");
    const whole = readdirSync(folder).reduce((sum, f) => sum + statSync(join(folder, f)).size, 0);
    const run = compress(source);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout).bytesBefore).toBe(whole);
    expect(existsSync(join(folder, "scan.glb"))).toBe(true);
  }, 60_000);
});

describe("slimModel on a glTF with its textures beside it", () => {
  test("the replaced originals are removed, so the film does not serve both", async () => {
    const folder = makeTempDir("gltf-");
    await slimModel(await texturedGltf(folder, "scan.gltf"));
    expect(readdirSync(folder).sort()).toEqual(["T_B.webp", "scan.bin", "scan.gltf"]);
  });

  test("an original another glTF in the folder still uses is kept", async () => {
    const folder = makeTempDir("gltf-");
    await texturedGltf(folder, "lod1.gltf");
    await slimModel(await texturedGltf(folder, "lod0.gltf"), folder);
    expect(readdirSync(folder)).toContain("T_B.png");
  });

  test("drops unused lower-LOD nodes and their billboard textures when full-detail meshes exist", async () => {
    const folder = makeTempDir("gltf-lod-");
    const doc = new Document();
    doc.createBuffer();
    const makePng = async (seed: number) => {
      const raw = Uint8Array.from({ length: 4 * 4 * 3 }, (_, i) => (i * seed) % 256);
      return sharp(raw, { raw: { width: 4, height: 4, channels: 3 } })
        .png()
        .toBuffer();
    };
    const leafTex = doc
      .createTexture("leaf")
      .setImage(await makePng(37))
      .setMimeType("image/png")
      .setURI("T_Leaf.png");
    const billboardTex = doc
      .createTexture("billboard")
      .setImage(await makePng(73))
      .setMimeType("image/png")
      .setURI("T_Billboard.png");
    const tri = (x: number, tex: typeof leafTex) =>
      doc.createMesh().addPrimitive(
        doc
          .createPrimitive()
          .setAttribute(
            "POSITION",
            doc
              .createAccessor()
              .setType("VEC3")
              .setArray(new Float32Array([0, 0, 0, x, 0, 0, 0, 1, 0])),
          )
          .setMaterial(doc.createMaterial().setBaseColorTexture(tex)),
      );
    const lod0 = doc.createNode("SM_Fern_VarA").setMesh(tri(1, leafTex));
    const lod1 = doc
      .createNode("SM_Fern_VarA_LOD1")
      .setMesh(tri(2, billboardTex))
      .setExtras({ lod: { index: 1 } });
    const lod2Child = doc.createNode("SM_Fern_VarA_LOD2_Card").setMesh(tri(3, billboardTex));
    const lod2 = doc
      .createNode("SM_Fern_VarA_LOD2")
      .setExtras({ lod: { index: 2 } })
      .addChild(lod2Child);
    doc.createScene().addChild(lod0).addChild(lod1).addChild(lod2);

    const path = join(folder, "fern.gltf");
    await io.write(path, doc);

    await slimModel(path, folder);

    const slimmed = await io.read(path);
    const names = slimmed
      .getRoot()
      .listNodes()
      .map((n) => n.getName());
    expect(names).toEqual(["SM_Fern_VarA"]);
    expect(slimmed.getRoot().listMeshes()).toHaveLength(1);
    const files = readdirSync(folder).sort();
    expect(files).toContain("T_Leaf.webp");
    expect(files).not.toContain("T_Billboard.png");
    expect(files).not.toContain("T_Billboard.webp");
  });

  test("strips explicit lod.index > 0 when lod.index === 0 is present, and keeps nodes if all nodes have lod.index > 0", async () => {
    const makeDoc = async (withLod0: boolean, fileName: string) => {
      const folder = makeTempDir("gltf-lod-explicit-");
      const doc = new Document();
      doc.createBuffer();
      const mesh = (x: number) =>
        doc.createMesh().addPrimitive(
          doc.createPrimitive().setAttribute(
            "POSITION",
            doc
              .createAccessor()
              .setType("VEC3")
              .setArray(new Float32Array([0, 0, 0, x, 0, 0, 0, 1, 0])),
          ),
        );
      const scene = doc.createScene();
      if (withLod0) {
        scene.addChild(
          doc
            .createNode("Hero_LOD0")
            .setMesh(mesh(1))
            .setExtras({ lod: { index: 0 } }),
        );
      }
      scene.addChild(
        doc
          .createNode("Hero_LOD1")
          .setMesh(mesh(2))
          .setExtras({ lod: { index: 1 } }),
      );
      const path = join(folder, fileName);
      await io.write(path, doc);
      await slimModel(path, folder);
      return (await io.read(path))
        .getRoot()
        .listNodes()
        .map((n) => n.getName());
    };

    expect(await makeDoc(true, "explicit.glb")).toEqual(["Hero_LOD0"]);
    expect(await makeDoc(false, "only-lod1.glb")).toEqual(["Hero_LOD1"]);
  });

  test("slimModel does not emit quantize TEXCOORD_0 warnings on tiled UVs", async () => {
    const folder = makeTempDir("glb-tiled-uv-");
    const doc = new Document();
    doc.createBuffer();
    const prim = doc
      .createPrimitive()
      .setAttribute(
        "POSITION",
        doc
          .createAccessor()
          .setType("VEC3")
          .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
      )
      .setAttribute(
        "TEXCOORD_0",
        doc
          .createAccessor()
          .setType("VEC2")
          .setArray(new Float32Array([0, 0, 4.5, 0, 0, -2.5])),
      );
    doc.createScene().addChild(doc.createNode("Tile").setMesh(doc.createMesh().addPrimitive(prim)));
    const path = join(folder, "tiled.glb");
    await io.write(path, doc);

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
    try {
      await slimModel(path, folder);
    } finally {
      console.warn = origWarn;
    }
    expect(warnings.filter((w) => /TEXCOORD_0|quantize/i.test(w))).toEqual([]);
  });
});

const writeRawGlbJson = (dir: string, name: string, payload: unknown) => {
  const jsonText = JSON.stringify(payload);
  const pad = (4 - (Buffer.byteLength(jsonText) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonText + " ".repeat(pad), "utf8");
  const total = 12 + 8 + jsonBuf.length;
  const buf = Buffer.alloc(total);
  buf.writeUInt32LE(0x46546c67, 0);
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(total, 8);
  buf.writeUInt32LE(jsonBuf.length, 12);
  buf.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(buf, 20);
  const path = join(dir, name);
  writeFileSync(path, buf);
  return path;
};

describe("glbBounds guards malformed or minimal GLBs instead of throwing", () => {
  test("returns finite min and size for a valid GLB", async () => {
    const path = await glb(false);
    const bounds = glbBounds(path);
    expect(bounds).not.toBeNull();
    expect(bounds!.min).toEqual([0, 0, 0]);
    expect(bounds!.size).toEqual([1, 1, 0]);
  });

  test("returns null cleanly for missing scenes, missing accessors, non-finite bounds, or truncated files", () => {
    const dir = makeTempDir("glb-bad-");
    expect(
      glbBounds(writeRawGlbJson(dir, "no-scenes.glb", { asset: { version: "2.0" } })),
    ).toBeNull();
    expect(
      glbBounds(
        writeRawGlbJson(dir, "no-pos.glb", {
          asset: { version: "2.0" },
          scene: 0,
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0 }],
          meshes: [{ primitives: [{ attributes: {} }] }],
          accessors: [],
        }),
      ),
    ).toBeNull();
    expect(
      glbBounds(
        writeRawGlbJson(dir, "bad-minmax.glb", {
          asset: { version: "2.0" },
          scene: 0,
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0 }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
          accessors: [{ min: [0, 0], max: [1, 1, 1] }],
        }),
      ),
    ).toBeNull();
    const truncated = join(dir, "truncated.glb");
    writeFileSync(truncated, Buffer.from("glTF"));
    expect(glbBounds(truncated)).toBeNull();
  });
});
