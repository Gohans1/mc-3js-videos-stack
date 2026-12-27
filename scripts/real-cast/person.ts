import {
  type Accessor,
  type Document,
  Logger,
  type Node,
  NodeIO,
  Primitive,
  type Scene,
  type Texture,
} from "@gltf-transform/core";
import { ALL_EXTENSIONS, type Specular } from "@gltf-transform/extensions";
import { meshopt, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

function isZeroAccessor(acc: Accessor | null): boolean {
  if (!acc) return true;
  const arr = acc.getArray();
  if (!arr) return true;
  for (let i = 0; i < arr.length; i++) {
    if (Math.abs(arr[i]!) > 1e-5) return false;
  }
  return true;
}

async function isConstantOpaqueAlphaImage(bytes: Uint8Array): Promise<boolean> {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels < 4 || data.length < 4) return false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false;
  }
  return true;
}

function sliceGltfAccessor(doc: Document, src: Accessor, vertList: Uint32Array): Accessor {
  const srcArr = src.getArray();
  if (!srcArr) return src;
  const elemSize = src.getElementSize();
  const Ctor = srcArr.constructor as new (length: number) => NonNullable<typeof srcArr>;
  const dstArr = new Ctor(vertList.length * elemSize);
  for (let i = 0; i < vertList.length; i++) {
    const sOff = vertList[i]! * elemSize;
    const dOff = i * elemSize;
    for (let k = 0; k < elemSize; k++) {
      dstArr[dOff + k] = srcArr[sOff + k]!;
    }
  }
  return doc
    .createAccessor()
    .setType(src.getType())
    .setNormalized(src.getNormalized())
    .setArray(dstArr)
    .setBuffer(src.getBuffer());
}

function splitPrimitiveStaticMorph(
  doc: Document,
  prim: Primitive,
  unusedAccessors: Set<Accessor>,
): { staticPrim: Primitive; morphPrim: Primitive } | null {
  if (prim.getMode() !== Primitive.Mode.TRIANGLES) return null;
  const posAcc = prim.getAttribute("POSITION");
  if (!posAcc) return null;
  const verts = posAcc.getCount();
  const targets = prim.listTargets();
  if (verts === 0 || targets.length === 0) return null;

  const idxAcc = prim.getIndices();
  const rawIndexCount = idxAcc ? idxAcc.getCount() : verts;
  if (rawIndexCount < 3) return null;

  let hasPos = false;
  let hasNorm = false;
  let hasColor = false;
  const moved = new Uint8Array(verts);
  const elem: number[] = [];

  for (const target of targets) {
    for (const semantic of target.listSemantics()) {
      if (semantic === "POSITION") hasPos = true;
      else if (semantic === "NORMAL") hasNorm = true;
      else if (semantic === "COLOR_0") hasColor = true;
      const acc = target.getAttribute(semantic);
      if (!acc) continue;
      const elemSize = acc.getElementSize();
      const count = Math.min(verts, acc.getCount());
      elem.length = elemSize;
      for (let v = 0; v < count; v++) {
        if (moved[v]) continue;
        acc.getElement(v, elem);
        let sq = 0;
        for (let c = 0; c < elemSize; c++) {
          const d = elem[c]!;
          sq += d * d;
        }
        if (sq > 1e-10) moved[v] = 1;
      }
    }
  }
  const vdc = Math.max(1, (hasPos ? 1 : 0) + (hasNorm ? 1 : 0) + (hasColor ? 1 : 0));

  const staticRemap = new Int32Array(verts).fill(-1);
  const morphRemap = new Int32Array(verts).fill(-1);
  const staticVertsArr: number[] = [];
  const morphVertsArr: number[] = [];
  const staticIndices: number[] = [];
  const morphIndices: number[] = [];
  let staticTris = 0;
  let morphTris = 0;

  const mapStatic = (v: number): number => {
    let id = staticRemap[v]!;
    if (id === -1) {
      id = staticVertsArr.length;
      staticRemap[v] = id;
      staticVertsArr.push(v);
    }
    return id;
  };
  const mapMorph = (v: number): number => {
    let id = morphRemap[v]!;
    if (id === -1) {
      id = morphVertsArr.length;
      morphRemap[v] = id;
      morphVertsArr.push(v);
    }
    return id;
  };

  for (let i = 0; i + 2 < rawIndexCount; i += 3) {
    const a = idxAcc ? idxAcc.getScalar(i) : i;
    const b = idxAcc ? idxAcc.getScalar(i + 1) : i + 1;
    const c = idxAcc ? idxAcc.getScalar(i + 2) : i + 2;
    if (moved[a] || moved[b] || moved[c]) {
      morphIndices.push(mapMorph(a), mapMorph(b), mapMorph(c));
      morphTris++;
    } else {
      staticIndices.push(mapStatic(a), mapStatic(b), mapStatic(c));
      staticTris++;
    }
  }

  const morphVerts = morphVertsArr.length;
  if (
    staticTris === 0 ||
    morphTris === 0 ||
    !(verts * vdc > 16384 || morphVerts < verts * 0.75)
  ) {
    return null;
  }

  const staticVertices = Uint32Array.from(staticVertsArr);
  const morphVertices = Uint32Array.from(morphVertsArr);
  const buf = posAcc.getBuffer();

  const staticPrim = doc
    .createPrimitive()
    .setMode(prim.getMode())
    .setMaterial(prim.getMaterial())
    .setExtras({ ...prim.getExtras() });
  const morphPrim = doc
    .createPrimitive()
    .setMode(prim.getMode())
    .setMaterial(prim.getMaterial())
    .setExtras({ ...prim.getExtras() });

  for (const semantic of prim.listSemantics()) {
    const acc = prim.getAttribute(semantic);
    if (!acc) continue;
    staticPrim.setAttribute(semantic, sliceGltfAccessor(doc, acc, staticVertices));
    morphPrim.setAttribute(semantic, sliceGltfAccessor(doc, acc, morphVertices));
    unusedAccessors.add(acc);
  }
  if (idxAcc) unusedAccessors.add(idxAcc);

  const staticIdxArr =
    staticVertices.length <= 65535 ? new Uint16Array(staticIndices) : new Uint32Array(staticIndices);
  const morphIdxArr =
    morphVertices.length <= 65535 ? new Uint16Array(morphIndices) : new Uint32Array(morphIndices);
  staticPrim.setIndices(
    doc.createAccessor().setType("SCALAR").setArray(staticIdxArr).setBuffer(buf),
  );
  morphPrim.setIndices(
    doc.createAccessor().setType("SCALAR").setArray(morphIdxArr).setBuffer(buf),
  );

  for (const target of targets) {
    const nextTarget = doc.createPrimitiveTarget(target.getName());
    for (const semantic of target.listSemantics()) {
      const acc = target.getAttribute(semantic);
      if (!acc) continue;
      nextTarget.setAttribute(semantic, sliceGltfAccessor(doc, acc, morphVertices));
      unusedAccessors.add(acc);
    }
    morphPrim.addTarget(nextTarget);
  }

  return { staticPrim, morphPrim };
}

export async function optimizeCastDocument(doc: Document): Promise<{
  strippedSpecularMaps: number;
  strippedZeroMorphs: number;
  splitMeshes: number;
}> {
  const root = doc.getRoot();
  let strippedSpecularMaps = 0;
  let strippedZeroMorphs = 0;
  let splitMeshes = 0;

  const alphaCache = new Map<Texture, boolean>();
  const removedTextures = new Set<Texture>();
  for (const mat of root.listMaterials()) {
    const spec = mat.getExtension<Specular>("KHR_materials_specular");
    const specTex = spec?.getSpecularTexture();
    if (!spec || !specTex) continue;
    let isOpaque = alphaCache.get(specTex);
    if (isOpaque === undefined) {
      const img = specTex.getImage();
      isOpaque = img ? await isConstantOpaqueAlphaImage(img) : false;
      alphaCache.set(specTex, isOpaque);
    }
    if (isOpaque) {
      spec.setSpecularTexture(null);
      removedTextures.add(specTex);
      strippedSpecularMaps++;
    }
  }
  for (const tex of removedTextures) {
    if (tex.listParents().every((p) => p === root)) {
      tex.dispose();
    }
  }

  const unusedAccessors = new Set<Accessor>();
  for (const mesh of root.listMeshes()) {
    const prims = mesh.listPrimitives();
    if (!prims.length) continue;
    const targetCount = prims[0]!.listTargets().length;
    if (targetCount === 0) continue;

    const extras = { ...(mesh.getExtras() as Record<string, unknown>) };
    const origNames = Array.isArray(extras.targetNames)
      ? (extras.targetNames as string[])
      : undefined;
    const origWeights = mesh.getWeights();

    const perPrimKeep = prims.map((prim) => {
      const targets = prim.listTargets();
      const keep: number[] = [];
      for (let i = 0; i < targets.length; i++) {
        if (!isZeroAccessor(targets[i]!.getAttribute("POSITION"))) keep.push(i);
      }
      return keep;
    });

    if (perPrimKeep.every((keep) => keep.length === targetCount)) continue;

    const prunePrimitive = (prim: (typeof prims)[number], keepSet: Set<number>) => {
      for (const [i, target] of [...prim.listTargets()].entries()) {
        if (keepSet.has(i)) continue;
        for (const attr of target.listAttributes()) unusedAccessors.add(attr);
        prim.removeTarget(target);
        target.dispose();
        strippedZeroMorphs++;
      }
    };

    const setMeshMorphMeta = (targetMesh: typeof mesh, keep: number[]) => {
      const nextExtras = { ...extras };
      if (keep.length > 0 && origNames) {
        nextExtras.targetNames = keep.map((i) => origNames[i]!);
      } else {
        delete nextExtras.targetNames;
      }
      targetMesh.setExtras(nextExtras);
      targetMesh.setWeights(
        keep.length > 0 && origWeights.length > 0 ? keep.map((i) => origWeights[i] ?? 0) : [],
      );
    };

    const firstKey = perPrimKeep[0]!.join(",");
    const allSame = perPrimKeep.every((keep) => keep.join(",") === firstKey);

    if (allSame || prims.length === 1) {
      const keep = perPrimKeep[0]!;
      const keepSet = new Set(keep);
      for (const prim of prims) prunePrimitive(prim, keepSet);
      setMeshMorphMeta(mesh, keep);
      for (const node of root.listNodes()) {
        if (node.getMesh() !== mesh) continue;
        const nodeWeights = node.getWeights();
        if (nodeWeights.length > 0) {
          node.setWeights(keep.length > 0 ? keep.map((i) => nodeWeights[i] ?? 0) : []);
        }
      }
      continue;
    }

    splitMeshes++;
    const splitList: { mesh: typeof mesh; name: string; keep: number[] }[] = [];
    for (let pIdx = 0; pIdx < prims.length; pIdx++) {
      const prim = prims[pIdx]!;
      const keep = perPrimKeep[pIdx]!;
      const keepSet = new Set(keep);
      prunePrimitive(prim, keepSet);
      mesh.removePrimitive(prim);
      const subName = prim.getMaterial()?.getName() || `${mesh.getName() || "Mesh"}_${pIdx}`;
      const subMesh = doc.createMesh(subName).addPrimitive(prim);
      setMeshMorphMeta(subMesh, keep);
      splitList.push({ mesh: subMesh, name: subName, keep });
    }

    for (const node of root.listNodes()) {
      if (node.getMesh() !== mesh) continue;
      const skin = node.getSkin();
      const nodeExtras = node.getExtras();
      const hasExtras = Object.keys(nodeExtras).length > 0;
      const nodeWeights = node.getWeights();
      node.setMesh(null);
      node.setSkin(null);
      if (nodeWeights.length > 0) node.setWeights([]);
      for (const entry of splitList) {
        const child = doc.createNode(entry.name).setMesh(entry.mesh);
        if (hasExtras) child.setExtras({ ...nodeExtras });
        if (skin) child.setSkin(skin);
        if (nodeWeights.length > 0 && entry.keep.length > 0) {
          child.setWeights(entry.keep.map((i) => nodeWeights[i] ?? 0));
        }
        node.addChild(child);
      }
    }
    mesh.dispose();
  }

  for (const mesh of root.listMeshes()) {
    const prims = mesh.listPrimitives();
    if (prims.length !== 1) continue;
    const prim = prims[0]!;
    if (prim.listTargets().length === 0) continue;

    const split = splitPrimitiveStaticMorph(doc, prim, unusedAccessors);
    if (!split) continue;

    const meshName = mesh.getName() || "Mesh";
    const origExtras = { ...(mesh.getExtras() as Record<string, unknown>) };
    const origWeights = mesh.getWeights();
    const staticExtras = { ...origExtras };
    delete staticExtras.targetNames;

    const morphMesh = doc.createMesh(`${meshName}__morph`).addPrimitive(split.morphPrim);
    morphMesh.setExtras(origExtras);
    if (origWeights.length > 0) morphMesh.setWeights(origWeights);

    mesh.removePrimitive(prim);
    for (const target of prim.listTargets()) {
      prim.removeTarget(target);
      target.dispose();
    }
    prim.dispose();
    mesh.addPrimitive(split.staticPrim);
    mesh.setExtras(staticExtras);
    mesh.setWeights([]);

    for (const node of root.listNodes()) {
      if (node.getMesh() !== mesh) continue;
      const morphNode = doc
        .createNode(`${node.getName() || meshName}__morph`)
        .setMesh(morphMesh)
        .setTranslation(node.getTranslation())
        .setRotation(node.getRotation())
        .setScale(node.getScale())
        .setExtras({ ...node.getExtras() });
      const skin = node.getSkin();
      if (skin) morphNode.setSkin(skin);
      const nodeWeights = node.getWeights();
      if (nodeWeights.length > 0) {
        morphNode.setWeights(nodeWeights);
        node.setWeights([]);
      }
      for (const parent of node.listParents()) {
        if (parent.propertyType === "Node") {
          (parent as Node).addChild(morphNode);
        } else if (parent.propertyType === "Scene") {
          (parent as Scene).addChild(morphNode);
        }
      }
    }
    splitMeshes++;
  }

  for (const acc of unusedAccessors) {
    if (acc.listParents().every((p) => p === root)) {
      acc.dispose();
    }
  }

  return { strippedSpecularMaps, strippedZeroMorphs, splitMeshes };
}

async function packPerson({ raw, out, texture }: { raw: string; out: string; texture?: number }) {
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
  const person = await io.read(raw);
  await optimizeCastDocument(person);
  if (texture)
    await person.transform(
      textureCompress({ encoder: sharp, targetFormat: "webp", resize: [texture, texture] }),
    );
  await person.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
  await io.write(out, person);
}

if (import.meta.main) await packPerson(JSON.parse(await Bun.stdin.text()));
