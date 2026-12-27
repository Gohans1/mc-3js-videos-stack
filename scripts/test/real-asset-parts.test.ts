import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";

import { modelParts } from "../real-asset/parts";
import { HERO_FBX, SKELETON_MIXAMO_FBX } from "./fixtures/parts-fbx";
import { MC } from "./mc";

const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "parts-"));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const partsText = (model: string) => {
  const run = Bun.spawnSync([MC, "real-asset", "parts", model]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  return run.stdout.toString();
};

async function street() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const paint = doc.createMaterial("bin paint").setBaseColorTexture(
    doc
      .createTexture("albedo")
      .setMimeType("image/png")
      .setImage(new Uint8Array([1])),
  );
  const triangle = (width: number) =>
    doc.createMesh().addPrimitive(
      doc
        .createPrimitive()
        .setMaterial(paint)
        .setAttribute(
          "POSITION",
          doc
            .createAccessor()
            .setType("VEC3")
            .setBuffer(buffer)
            .setArray(new Float32Array([0, 0, 0, width, 0, 0, 0, 1, 0.5])),
        ),
    );
  const bin = doc.createNode("metal street props low poly.006").setMesh(triangle(2));
  const tree = doc.createNode("Coniferous Sapling_4").setMesh(triangle(1)).setScale([3, 3, 3]);
  const twin = doc.createNode("Coniferous Sapling_4").setMesh(triangle(1));
  doc.createScene().addChild(bin).addChild(tree).addChild(twin);
  const times = doc
    .createAccessor()
    .setType("SCALAR")
    .setBuffer(buffer)
    .setArray(new Float32Array([0, 1.5]));
  const moves = doc
    .createAccessor()
    .setType("VEC3")
    .setBuffer(buffer)
    .setArray(new Float32Array([0, 0, 0, 0, 1, 0]));
  const sampler = doc.createAnimationSampler().setInput(times).setOutput(moves);
  doc
    .createAnimation("Lid_Open")
    .addSampler(sampler)
    .addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(bin)
        .setTargetPath("translation")
        .setSampler(sampler),
    );
  const path = join(makeTempDir(), "street.glb");
  await new NodeIO().write(path, doc);
  return path;
}

test("a model's parts come back under the names three.js gives them, with their size in metres", async () => {
  const model = await modelParts(await street());

  const bin = model.parts.find((part) => part.name === "metal_street_props_low_poly006");
  expect(bin?.size).toEqual([2, 1, 0.5]);
  const tree = model.parts.filter((part) => part.name === "Coniferous_Sapling_4");
  expect(tree.map((part) => part.size)).toEqual([
    [3, 3, 1.5],
    [1, 1, 0.5],
  ]);
  expect(model.size).toEqual([3, 3, 1.5]);
});

async function zUpRig() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const hips = doc.createNode("pelvis").setTranslation([0, 0, 0.9]);
  hips.addChild(doc.createNode("Head").setTranslation([0, 0, 0.6]));
  const root = doc.createNode("root").setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]).addChild(hips);
  doc.createScene().addChild(root);
  const clip = (name: string, to: [number, number, number]) => {
    const sampler = doc
      .createAnimationSampler()
      .setInput(doc.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Float32Array([0, 1])))
      .setOutput(
        doc
          .createAccessor()
          .setType("VEC3")
          .setBuffer(buffer)
          .setArray(new Float32Array([0, 0, 0.9, ...to])),
      );
    doc
      .createAnimation(name)
      .addSampler(sampler)
      .addChannel(doc.createAnimationChannel().setTargetNode(hips).setTargetPath("translation").setSampler(sampler));
  };
  clip("Walk", [0, -1, 0.9]);
  clip("ClimbUp", [0, 0, 1.9]);
  const path = join(makeTempDir(), "rig.glb");
  await new NodeIO().write(path, doc);
  return path;
}

test("a rigged GLB's clips say how far they travel and rise, measured in the world", async () => {
  const text = partsText(await zUpRig());

  expect(text).toContain("Walk  1 s  (1 s, forward 1 m/s, loops, stand)");
  expect(text).toContain("ClimbUp  1 s  (1 s, in place, once, stand, rises 1 m)");
});

test("materials list their texture slots and clips their length", async () => {
  const model = await modelParts(await street());

  expect(model.materials).toEqual([{ name: "bin paint", maps: ["baseColor"] }]);
  expect(model.clips).toEqual([{ name: "Lid_Open", seconds: 1.5 }]);
});

test("the printed list warns about a name several parts share", async () => {
  const text = partsText(await street());

  expect(text).toContain("(names as three.js gives them: pass to pickPart / getObjectByName):");
  expect(text).toContain("metal_street_props_low_poly006  2 x 1 x 0.5 m");
  expect(text).toMatch(/Coniferous_Sapling_4.*2 parts share this name/);
  expect(text).toContain("Lid_Open  1.5 s");
});

test("real-asset parts --all lists all parts beyond the 80-part limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "parts-all-"));
  try {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const mesh = doc.createMesh().addPrimitive(
      doc.createPrimitive().setAttribute(
        "POSITION",
        doc
          .createAccessor()
          .setType("VEC3")
          .setBuffer(buffer)
          .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
      ),
    );
    const scene = doc.createScene();
    for (let i = 1; i <= 85; i++) {
      scene.addChild(doc.createNode(`Part_${i}`).setMesh(mesh));
    }
    const glb = join(dir, "many.glb");
    await new NodeIO().write(glb, doc);

    const run = Bun.spawnSync([MC, "real-asset", "parts", glb, "--all"]);
    const out = run.stdout.toString();
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(out).toContain("Part_85  1 x 1 x 0 m");
    expect(out).not.toContain("--all lists every part");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lower LOD nodes stripped by loadModel are left out of parts, materials, and whole-model size", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const primaryMat = doc.createMaterial("MI_fern");
  const billboardMat = doc.createMaterial("MI_fern_Billboard");
  const box = (size: number, material: ReturnType<Document["createMaterial"]>) =>
    doc.createMesh().addPrimitive(
      doc
        .createPrimitive()
        .setMaterial(material)
        .setAttribute(
          "POSITION",
          doc
            .createAccessor()
            .setType("VEC3")
            .setBuffer(buffer)
            .setArray(new Float32Array([0, 0, 0, size, 0, 0, 0, size, size])),
        ),
    );
  const varA = doc.createNode("SM_fern_VarA").setMesh(box(0.5, primaryMat));
  const lod1 = doc
    .createNode("SM_fern_VarA_LOD1")
    .setMesh(box(5, primaryMat))
    .setExtras({ lod: { index: 1 } });
  const lod2Child = doc.createNode("SM_fern_VarA_LOD2_mesh").setMesh(box(9, billboardMat));
  const lod2 = doc
    .createNode("SM_fern_VarA_LOD2")
    .setExtras({ lod: { index: 2 } })
    .addChild(lod2Child);
  doc.createScene().addChild(varA).addChild(lod1).addChild(lod2);
  const path = join(makeTempDir(), "fern.glb");
  await new NodeIO().write(path, doc);

  const model = await modelParts(path);
  expect(model.parts.map((p) => p.name)).toEqual(["SM_fern_VarA"]);
  expect(model.materials.map((m) => m.name)).toEqual(["MI_fern"]);
  expect(model.size).toEqual([0.5, 0.5, 0.5]);
});

test("keeps lower-LOD nodes and materials when no primary mesh exists", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const lodMat = doc.createMaterial("MI_only_lod");
  const mesh = doc.createMesh().addPrimitive(
    doc
      .createPrimitive()
      .setMaterial(lodMat)
      .setAttribute(
        "POSITION",
        doc
          .createAccessor()
          .setType("VEC3")
          .setBuffer(buffer)
          .setArray(new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 1])),
      ),
  );
  const lod1 = doc
    .createNode("SM_Only_LOD1")
    .setMesh(mesh)
    .setExtras({ lod: { index: 1 } });
  doc.createScene().addChild(lod1);
  const path = join(makeTempDir(), "only-lod.glb");
  await new NodeIO().write(path, doc);

  const model = await modelParts(path);
  expect(model.parts.map((p) => p.name)).toEqual(["SM_Only_LOD1"]);
  expect(model.materials.map((m) => m.name)).toEqual(["MI_only_lod"]);
  expect(model.size).toEqual([2, 1, 1]);
});

test("skinned GLBs omit raw quantized bounds as rigged and deduplicate repeated skin lines", async () => {
  const male = join(
    import.meta.dir,
    "../../templates/real-film/assets/public/cast/Male_Adult_08.glb",
  );
  const woman = join(import.meta.dir, "../../packages/real-actor/test/fixtures/cast/woman_asian.glb");

  const maleModel = await modelParts(male);
  expect(maleModel.size).toBeNull();
  expect(maleModel.parts.every((p) => p.size === null)).toBe(true);
  expect(maleModel.shapes).toBe(67);
  const maleText = partsText(male);
  expect(maleText).toContain("whole model rigged");
  expect(maleText).toContain("shapes: 67");
  expect(maleText).not.toContain("0.004");
  expect(maleText).not.toContain("no geometry");

  const womanModel = await modelParts(woman);
  expect(womanModel.size).toBeNull();
  const womanText = partsText(woman);
  const skinLines = womanText.split("\n").filter((l) => l.startsWith("skin: "));
  expect(skinLines).toEqual(["skin: 52 bones, root mixamorigHips"]);
});

test("fbxParts reads real clips, meshes, materials and skins from FBX without assuming mixamo.com", async () => {
  const path = join(makeTempDir(), "hero.fbx");
  writeFileSync(path, HERO_FBX);

  const model = await modelParts(path);
  expect(model.size).toBeNull();
  expect(model.parts).toEqual([
    { name: "HeroMesh", size: null, min: null, max: null, meshes: 1 },
    { name: "Crate", size: [2, 1, 0.5], min: [0, 0, 0], max: [2, 1, 0.5], meshes: 1 },
  ]);
  expect(model.materials).toContainEqual({ name: "HeroMat", maps: ["baseColor"] });
  expect(model.skins).toEqual([{ joints: 2, root: "Hips" }]);
  expect(model.clips).toEqual([{ name: "WalkCycle", seconds: 1.5 }]);
});

test("reports unique morph target count across meshes and omits shapes line on static 0-morph models", async () => {
  const plain = await street();
  const staticModel = await modelParts(plain);
  expect(staticModel.shapes).toBe(0);
  expect(partsText(plain)).not.toContain("shapes:");

  const doc = new Document();
  const buffer = doc.createBuffer();
  const delta = () =>
    doc
      .createAccessor()
      .setType("VEC3")
      .setBuffer(buffer)
      .setArray(new Float32Array([0, 0.1, 0, 0, 0, 0, 0, 0, 0]));
  const makeMesh = (name: string, targetNames: string[]) => {
    const prim = doc.createPrimitive().setAttribute(
      "POSITION",
      doc
        .createAccessor()
        .setType("VEC3")
        .setBuffer(buffer)
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
    );
    for (const targetName of targetNames) {
      prim.addTarget(doc.createPrimitiveTarget(targetName).setAttribute("POSITION", delta()));
    }
    return doc.createMesh(name).addPrimitive(prim);
  };
  const head = doc.createNode("Head").setMesh(makeMesh("HeadMesh", ["eyeBlinkLeft", "jawOpen"]));
  const brows = doc.createNode("Brows").setMesh(makeMesh("BrowsMesh", ["jawOpen", "browInnerUp"]));
  doc.createScene().addChild(head).addChild(brows);

  const path = join(makeTempDir(), "morphs.glb");
  await new NodeIO().write(path, doc);

  const model = await modelParts(path);
  expect(model.shapes).toBe(3);
  expect(partsText(path)).toContain("shapes: 3");
});

test("prints shapes: 0 on a skinned GLB with no morph targets so callers see setFace cannot run", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const rootBone = doc.createNode("Hips");
  const skin = doc
    .createSkin("Rig")
    .addJoint(rootBone)
    .setSkeleton(rootBone)
    .setInverseBindMatrices(
      doc
        .createAccessor()
        .setType("MAT4")
        .setBuffer(buffer)
        .setArray(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])),
    );
  const prim = doc
    .createPrimitive()
    .setAttribute(
      "POSITION",
      doc
        .createAccessor()
        .setType("VEC3")
        .setBuffer(buffer)
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
    )
    .setAttribute(
      "JOINTS_0",
      doc.createAccessor().setType("VEC4").setBuffer(buffer).setArray(new Uint16Array(12)),
    )
    .setAttribute(
      "WEIGHTS_0",
      doc
        .createAccessor()
        .setType("VEC4")
        .setBuffer(buffer)
        .setArray(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])),
    );
  const body = doc
    .createNode("Body")
    .setMesh(doc.createMesh("BodyMesh").addPrimitive(prim))
    .setSkin(skin);
  doc.createScene().addChild(rootBone).addChild(body);

  const path = join(makeTempDir(), "rigged-no-morphs.glb");
  await new NodeIO().write(path, doc);

  const model = await modelParts(path);
  expect(model.skins).toEqual([{ joints: 1, root: "Hips" }]);
  expect(model.shapes).toBe(0);
  const text = partsText(path);
  expect(text).toContain("shapes: 0");
  expect(text).toContain("(names as three.js gives them: getObjectByName):");
  expect(text).not.toContain("pickPart");
});

test("modelParts retains rounded min/max bounds on root and parts and formats them in the printed list", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh().addPrimitive(
    doc.createPrimitive().setAttribute(
      "POSITION",
      doc
        .createAccessor()
        .setType("VEC3")
        .setBuffer(buffer)
        .setArray(new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0.5])),
    ),
  );
  doc.createScene().addChild(doc.createNode("Sign").setMesh(mesh).setTranslation([1, 2, -0.5]));
  const glb = join(makeTempDir(), "bounds.glb");
  await new NodeIO().write(glb, doc);

  const model = await modelParts(glb);
  expect(model.min).toEqual([1, 2, -0.5]);
  expect(model.max).toEqual([3, 3, 0]);
  expect(model.parts[0]).toMatchObject({
    name: "Sign",
    min: [1, 2, -0.5],
    max: [3, 3, 0],
    size: [2, 1, 0.5],
  });
  const text = partsText(glb);
  expect(text).toContain("whole model 2 x 1 x 0.5 m at [1, 2, -0.5]..[3, 3, 0]");
  expect(text).toContain("Sign  2 x 1 x 0.5 m at [1, 2, -0.5]..[3, 3, 0]");
});

test("fbxParts reports skeleton bones and Mixamo clipFacts for skeleton-only motion FBX", async () => {
  const path = join(makeTempDir(), "walk.fbx");
  writeFileSync(path, SKELETON_MIXAMO_FBX);
  const model = await modelParts(path);
  expect(model.skins).toEqual([{ joints: 2, root: "mixamorigHips" }]);
  expect(model.clips[0]?.facts).toMatchObject({ moves: "forward", speed: 1, from: "stand" });
  expect(partsText(path)).toContain("skin: 2 bones, root mixamorigHips");
  expect(partsText(path)).toContain("forward 1 m/s");
});
