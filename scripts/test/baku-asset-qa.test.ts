import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Document, NodeIO, Primitive } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshGPUInstancing } from "@gltf-transform/extensions";
import sharp from "sharp";

import {
  auditGeometryHealth,
  auditSceneDrawBudget,
  auditUvChannels,
  inspectModel,
  parseKtx2FormatInfo,
} from "../real-asset/check.ts";

const temps: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "baku-asset-qa-"));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeKtx2Header(opts: {
  width: number;
  height: number;
  vkFormat: number;
  levelCount: number;
}): Uint8Array {
  const bytes = new Uint8Array(80);
  const magic = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  bytes.set(magic, 0);
  const v = new DataView(bytes.buffer);
  v.setUint32(12, opts.vkFormat, true);
  v.setUint32(16, 1, true);
  v.setUint32(20, opts.width, true);
  v.setUint32(24, opts.height, true);
  v.setUint32(28, 0, true);
  v.setUint32(32, 0, true);
  v.setUint32(36, 1, true);
  v.setUint32(40, opts.levelCount, true);
  v.setUint32(44, 0, true);
  return bytes;
}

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

describe("auditGeometryHealth", () => {
  test("counts nonFinitePositions, degenerateTris, nonManifoldEdges, boundaryEdges and skips non-triangles", () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(
        new Float32Array([
          0, 0, 0,
          1, 0, 0,
          0, 1, 0,
          0, 0, 1,
          0, -1, 0,
          2, 0, 0,
          Number.NaN, 0, 0,
        ]),
      )
      .setBuffer(buf);
    const idx = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(
        new Uint16Array([
          0, 1, 2,
          0, 1, 3,
          0, 1, 4,
          0, 1, 5,
          0, 0, 1,
        ]),
      )
      .setBuffer(buf);
    const triPrim = doc
      .createPrimitive()
      .setMode(Primitive.Mode.TRIANGLES)
      .setAttribute("POSITION", pos)
      .setIndices(idx);
    const linePos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([Number.POSITIVE_INFINITY, 0, 0, 1, 0, 0]))
      .setBuffer(buf);
    const linePrim = doc
      .createPrimitive()
      .setMode(Primitive.Mode.LINES)
      .setAttribute("POSITION", linePos);
    const mesh = doc.createMesh("Mixed").addPrimitive(triPrim).addPrimitive(linePrim);
    doc.createScene("Scene").addChild(doc.createNode("MixedNode").setMesh(mesh));

    const res = auditGeometryHealth(doc);
    expect(res.nonFinitePositions).toBe(1);
    expect(res.degenerateTris).toBe(2);
    expect(res.nonManifoldEdges).toBe(1);
    expect(res.boundaryEdges).toBe(8);
    expect(res.warnings.map((w) => w.code)).toContain("non-finite-positions");
    expect(res.warnings.map((w) => w.code)).toContain("degenerate-tris");
    expect(res.warnings.map((w) => w.code)).toContain("non-manifold-edges");
  });

  test("handles non-indexed TRIANGLES cleanly", () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    const prim = doc.createPrimitive().setMode(Primitive.Mode.TRIANGLES).setAttribute("POSITION", pos);
    doc.createScene("Scene").addChild(doc.createNode("Tri").setMesh(doc.createMesh("Tri").addPrimitive(prim)));

    const res = auditGeometryHealth(doc);
    expect(res.nonFinitePositions).toBe(0);
    expect(res.degenerateTris).toBe(0);
    expect(res.nonManifoldEdges).toBe(0);
    expect(res.boundaryEdges).toBe(3);
    expect(res.warnings).toEqual([]);
  });

  test("does not double-count edges from duplicate-index degenerate triangles into false nonManifoldEdges", () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]))
      .setBuffer(buf);
    const idx = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(new Uint16Array([0, 1, 2, 0, 2, 3, 0, 0, 2]))
      .setBuffer(buf);
    const prim = doc
      .createPrimitive()
      .setMode(Primitive.Mode.TRIANGLES)
      .setAttribute("POSITION", pos)
      .setIndices(idx);
    doc.createScene("Scene").addChild(doc.createNode("Quad").setMesh(doc.createMesh("Quad").addPrimitive(prim)));

    const res = auditGeometryHealth(doc);
    expect(res.degenerateTris).toBe(1);
    expect(res.nonManifoldEdges).toBe(0);
    expect(res.warnings.map((w) => w.code)).toEqual(["degenerate-tris"]);
  });
});

describe("auditSceneDrawBudget", () => {
  test("multiplies drawnTriangles and drawnPrimitives by EXT_mesh_gpu_instancing TRANSLATION count and ranks top 3", () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const instExt = doc.createExtension(EXTMeshGPUInstancing);

    const makeTriMesh = (name: string, tris: number) => {
      const coords: number[] = [];
      for (let i = 0; i < tris; i++) {
        coords.push(0, 0, 0, 1, 0, 0, 0, 1, 0);
      }
      const pos = doc.createAccessor().setType("VEC3").setArray(new Float32Array(coords)).setBuffer(buf);
      const prim = doc.createPrimitive().setAttribute("POSITION", pos);
      return doc.createMesh(name).addPrimitive(prim);
    };

    const grassMesh = makeTriMesh("GrassBlade", 4);
    const trans = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array(12 * 3))
      .setBuffer(buf);
    const instData = instExt.createInstancedMesh().setAttribute("TRANSLATION", trans);
    const grassNode = doc
      .createNode("GrassField")
      .setMesh(grassMesh)
      .setExtension("EXT_mesh_gpu_instancing", instData);

    const heroMesh = makeTriMesh("HeroCrate", 20);
    const heroNode = doc.createNode("Hero").setMesh(heroMesh);
    const midMesh = makeTriMesh("Lamp", 10);
    const midNode = doc.createNode("Lamp").setMesh(midMesh);
    const smallMesh = makeTriMesh("Pebble", 2);
    const smallNode = doc.createNode("Pebble").setMesh(smallMesh);

    const scene = doc.createScene("Scene");
    scene.addChild(grassNode);
    scene.addChild(heroNode);
    scene.addChild(midNode);
    scene.addChild(smallNode);

    const budget = auditSceneDrawBudget(doc);
    expect(budget.uniqueTriangles).toBe(36);
    expect(budget.drawnTriangles).toBe(4 * 12 + 20 + 10 + 2);
    expect(budget.drawnPrimitives).toBe(12 + 1 + 1 + 1);
    expect(budget.topContributors.map((c) => c.name)).toEqual(["GrassField", "Hero", "Lamp"]);
    expect(budget.topContributors[0]!.instanceCount).toBe(12);
    expect(budget.topContributors[0]!.drawnTriangles).toBe(48);
  });
});

describe("auditUvChannels", () => {
  test("detects uv0Missing and flags uv1 out-of-bounds, collapsed, high-anisotropy, and overlapping islands", async () => {
    const dir = makeTemp();
    const doc = new Document();
    const buf = doc.createBuffer();
    const tex = doc
      .createTexture("albedo")
      .setMimeType("image/png")
      .setImage(await makePng(32, 32, [140, 120, 100]));
    const mat = doc.createMaterial("TexturedMat").setBaseColorTexture(tex);

    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(
        new Float32Array([
          0, 0, 0,
          1, 0, 0,
          1, 1, 0,
          0, 1, 0,
          25, 0, 0,
          0, 1, 0,
          0, 0, 2,
          1, 0, 2,
          0, 1, 2,
        ]),
      )
      .setBuffer(buf);
    const uv1 = doc
      .createAccessor()
      .setType("VEC2")
      .setArray(
        new Float32Array([
          0, 0,
          0.5, 0,
          0.5, 0.5,
          0, 0.5,
          1.25, 0,
          0, 0.5,
          0.1, 0.1,
          0.1, 0.1,
          0.1, 0.1,
        ]),
      )
      .setBuffer(buf);
    const idx = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(
        new Uint16Array([
          0, 1, 2,
          0, 2, 3,
          0, 1, 2,
          0, 4, 5,
          6, 7, 8,
        ]),
      )
      .setBuffer(buf);
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", pos)
      .setAttribute("TEXCOORD_1", uv1)
      .setIndices(idx)
      .setMaterial(mat);
    const mesh = doc.createMesh("BadUvMesh").addPrimitive(prim);
    doc.createScene("Scene").addChild(doc.createNode("BadUvNode").setMesh(mesh));

    const audit = auditUvChannels(doc);
    expect(audit.uv0Missing).toBe(1);
    expect(audit.hasUv1).toBe(true);
    expect(audit.uv1LightmapAudit).not.toBeNull();
    expect(audit.uv1LightmapAudit!.outOfUnitSquareVerts).toBe(1);
    expect(audit.uv1LightmapAudit!.collapsedUvTris).toBe(1);
    expect(audit.uv1LightmapAudit!.highAnisotropyTris).toBeGreaterThanOrEqual(1);
    expect(audit.uv1LightmapAudit!.estimatedOverlapPct).toBeGreaterThan(20);
    expect(audit.warnings.map((w) => w.code)).toContain("uv0-missing");
    expect(audit.warnings.map((w) => w.code)).toContain("uv1-out-of-bounds");
    expect(audit.warnings.map((w) => w.code)).toContain("uv1-collapsed-tris");
    expect(audit.warnings.map((w) => w.code)).toContain("uv1-high-anisotropy");
    expect(audit.warnings.map((w) => w.code)).toContain("uv1-overlap");

    const glbPath = join(dir, "uv-audit.glb");
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(glbPath, doc);
    const report = await inspectModel(glbPath);
    expect(report.uvAudit?.uv0Missing).toBe(1);
    expect(report.uvAudit?.hasUv1).toBe(true);
  });

  test("reports 0% overlap on clean non-overlapping split quad in TEXCOORD_1", () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]))
      .setBuffer(buf);
    const uv1 = doc
      .createAccessor()
      .setType("VEC2")
      .setArray(new Float32Array([0.05, 0.05, 0.95, 0.05, 0.95, 0.95, 0.05, 0.95]))
      .setBuffer(buf);
    const idx = doc
      .createAccessor()
      .setType("SCALAR")
      .setArray(new Uint16Array([0, 1, 2, 0, 2, 3]))
      .setBuffer(buf);
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", pos)
      .setAttribute("TEXCOORD_1", uv1)
      .setIndices(idx);
    doc.createScene("Scene").addChild(doc.createNode("Clean").setMesh(doc.createMesh("Clean").addPrimitive(prim)));

    const audit = auditUvChannels(doc);
    expect(audit.uv0Missing).toBe(0);
    expect(audit.uv1LightmapAudit?.outOfUnitSquareVerts).toBe(0);
    expect(audit.uv1LightmapAudit?.collapsedUvTris).toBe(0);
    expect(audit.uv1LightmapAudit?.highAnisotropyTris).toBe(0);
    expect(audit.uv1LightmapAudit?.estimatedOverlapPct).toBe(0);
    expect(audit.warnings).toEqual([]);
  });
});

describe("KTX2 vkFormat & levelCount resident VRAM", () => {
  test("parses vkFormat bytesPerTexel and mipFactor accurately and deduplicates shared buffers", async () => {
    const bc1 = makeKtx2Header({ width: 1024, height: 1024, vkFormat: 131, levelCount: 1 });
    const bc7RuntimeMip = makeKtx2Header({ width: 1024, height: 1024, vkFormat: 145, levelCount: 0 });
    const bc7Mip = makeKtx2Header({ width: 1024, height: 1024, vkFormat: 145, levelCount: 11 });
    const rgba16f = makeKtx2Header({ width: 1024, height: 1024, vkFormat: 97, levelCount: 1 });
    const rgba32f = makeKtx2Header({ width: 1024, height: 1024, vkFormat: 109, levelCount: 1 });

    expect(parseKtx2FormatInfo(bc1)?.bytesPerTexel).toBe(0.5);
    expect(parseKtx2FormatInfo(bc1)?.mipFactor).toBe(1);
    expect(parseKtx2FormatInfo(bc7RuntimeMip)?.mipFactor).toBeCloseTo(4 / 3, 5);
    expect(parseKtx2FormatInfo(bc7Mip)?.bytesPerTexel).toBe(1.0);
    expect(parseKtx2FormatInfo(bc7Mip)?.mipFactor).toBeCloseTo(4 / 3, 5);
    expect(parseKtx2FormatInfo(rgba16f)?.bytesPerTexel).toBe(8.0);
    expect(parseKtx2FormatInfo(rgba32f)?.bytesPerTexel).toBe(16.0);

    const dir = makeTemp();
    const doc = new Document();
    const buf = doc.createBuffer();
    const texA = doc.createTexture("tA").setMimeType("image/ktx2").setImage(rgba16f);
    const texB = doc.createTexture("tB").setMimeType("image/ktx2").setImage(new Uint8Array(rgba16f));
    const matA = doc.createMaterial("mA").setBaseColorTexture(texA);
    const matB = doc.createMaterial("mB").setBaseColorTexture(texB);
    const pos = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0]))
      .setBuffer(buf);
    const uv = doc
      .createAccessor()
      .setType("VEC2")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
      .setBuffer(buf);
    const primA = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(matA);
    const primB = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(matB);
    doc
      .createScene("Scene")
      .addChild(doc.createNode("Prop").setMesh(doc.createMesh("Prop").addPrimitive(primA).addPrimitive(primB)));

    const glbPath = join(dir, "ktx2-vram.glb");
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(glbPath, doc);
    const report = await inspectModel(glbPath);
    expect(report.vramMB).toBe(8);
  });
});
