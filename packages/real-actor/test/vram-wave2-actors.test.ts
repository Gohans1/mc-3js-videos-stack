import { describe, expect, spyOn, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { optimizeCastDocument } from "../../../scripts/real-cast/person";
import { addGrin } from "../src/expressions";
import { setFace } from "../src/face";
import { castPerson, releasePeople } from "../src/perform";
import {
  clearSharedPersonTextures,
  dressPerson,
  ensureFaceMorphs,
  loadPerson,
  splitStaticMorphMesh,
} from "../src/person";
import { findMouth } from "../src/puppet";
import { applyRealisticSkin, isSharedTextureSource, SKIN_MASK_LAYER } from "../src/skin";
import { createBalaclava, fatten, taperLegs } from "../src/wardrobe";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeSkinnedBox(
  size: [number, number, number],
  translate: [number, number, number],
  boneIdx: number,
  skel: THREE.Skeleton,
  name: string,
  matName: string,
  mhType: string,
): THREE.SkinnedMesh {
  const geo = new THREE.BoxGeometry(...size);
  geo.translate(...translate);
  const count = geo.getAttribute("position").count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    si[i * 4] = boneIdx;
    sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshPhysicalMaterial({ name: matName }));
  mesh.name = name;
  mesh.userData.MhObjectType = mhType;
  mesh.bind(skel);
  return mesh;
}

function buildGridRig(cols: number, rows: number, morphStartRow: number) {
  const root = new THREE.Group();
  root.name = "MakeHumanActor";
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 0.15, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.15, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.15, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.12, 0], neck);
  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const sh = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir, 0.08, 0], spine2);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir, 0, 0], sh);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.24 * dir, 0, 0], arm);
    makeBone(`mixamorig${side}Hand`, [0.22 * dir, 0, 0], fore);
    const up = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], up);
    makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
  }
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const spineIdx = bones.indexOf(spine1);
  const neckIdx = bones.indexOf(neck);
  const headIdx = bones.indexOf(head);
  const legIdx = bones.indexOf(root.getObjectByName("mixamorigLeftUpLeg") as THREE.Bone);

  const verts = cols * rows;
  const positions = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const skinIndex = new Uint16Array(verts * 4);
  const skinWeight = new Float32Array(verts * 4);

  for (let r = 0; r < rows; r++) {
    const t = r / (rows - 1);
    const y = 0.2 + t * 1.5;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const i = r * cols + c;
      positions[i * 3] = (u - 0.5) * 0.4;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = 0.1 * Math.cos((u - 0.5) * Math.PI);
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = t;
      skinIndex[i * 4] =
        r >= morphStartRow ? headIdx : r >= morphStartRow - 5 ? neckIdx : r < rows * 0.3 ? legIdx : spineIdx;
      skinWeight[i * 4] = 1;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const zeroPos = new Float32Array(verts * 3);
  const zeroNorm = new Float32Array(verts * 3);
  const puckerPos = new Float32Array(verts * 3);
  const puckerNorm = new Float32Array(verts * 3);
  const smilePos = new Float32Array(verts * 3);
  const smileNorm = new Float32Array(verts * 3);
  for (let r = morphStartRow; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      puckerPos[i * 3 + 2] = 0.015;
      puckerNorm[i * 3 + 1] = 0.02;
      smilePos[i * 3] = 0.01;
      smilePos[i * 3 + 1] = 0.008;
      smileNorm[i * 3] = 0.015;
    }
  }
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [
    new THREE.BufferAttribute(zeroPos, 3),
    new THREE.BufferAttribute(puckerPos, 3),
    new THREE.BufferAttribute(smilePos, 3),
  ];
  geo.morphAttributes.normal = [
    new THREE.BufferAttribute(zeroNorm, 3),
    new THREE.BufferAttribute(puckerNorm, 3),
    new THREE.BufferAttribute(smileNorm, 3),
  ];

  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();
  const bodyMesh = new THREE.SkinnedMesh(geo, new THREE.MeshPhysicalMaterial({ name: "Human.body" }));
  bodyMesh.name = "base.002";
  bodyMesh.renderOrder = 3;
  bodyMesh.userData.MhObjectType = "Basemesh";
  bodyMesh.morphTargetDictionary = { zeroDummy: 0, mouthPucker: 1, mouthSmileLeft: 2 };
  bodyMesh.morphTargetInfluences = [0, 0, 0];
  bodyMesh.bind(skel);

  const lashMesh = makeSkinnedBox([0.08, 0.015, 0.02], [0, 1.62, 0.11], headIdx, skel, "eyelashes", "Human.eyelashes", "Eyelashes");
  const shirtMesh = makeSkinnedBox([0.3, 0.4, 0.2], [0, 1.1, 0], spineIdx, skel, "shirt", "cotton_shirt", "Clothes");

  root.add(bodyMesh, lashMesh, shirtMesh);
  root.updateMatrixWorld(true);
  return { root, bodyMesh, origTris: indices.length / 3 };
}

describe("Wave-2 actor VRAM, morph splitting, leak fixes, and skin pore ALU guard", () => {
  test("splitStaticMorphMesh splits >16384-texel mesh watertightly after applyRealisticSkin and integrates with setFace, addGrin, findMouth, createBalaclava, fatten, and taperLegs", () => {
    const { root, bodyMesh, origTris } = buildGridRig(100, 90, 68);
    expect(bodyMesh.geometry.getAttribute("position").count * 2).toBeGreaterThan(16384);

    dressPerson(root);

    const morphSibling = root.getObjectByName("base.002__morph") as THREE.SkinnedMesh;
    expect(morphSibling).toBeInstanceOf(THREE.SkinnedMesh);
    expect(bodyMesh.morphTargetDictionary).toBeUndefined();
    expect(bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(bodyMesh.geometry.getAttribute("aSkinCurvature")).toBeDefined();
    expect(morphSibling.geometry.getAttribute("aSkinCurvature")).toBeDefined();
    expect(morphSibling.material).toBe(bodyMesh.material);
    expect(morphSibling.skeleton).toBe(bodyMesh.skeleton);
    expect(morphSibling.castShadow).toBe(bodyMesh.castShadow);
    expect(morphSibling.receiveShadow).toBe(bodyMesh.receiveShadow);
    expect(morphSibling.frustumCulled).toBe(bodyMesh.frustumCulled);
    expect(morphSibling.renderOrder).toBe(3);
    expect(morphSibling.layers.mask).toBe(bodyMesh.layers.mask);
    expect(morphSibling.layers.isEnabled(SKIN_MASK_LAYER)).toBe(true);
    expect(morphSibling.userData.MhObjectType).toBe("Basemesh");

    expect(morphSibling.geometry.morphAttributes.position).toBeUndefined();
    expect(Number.isFinite(findMouth(root)().y)).toBe(true);
    expect(morphSibling.geometry.morphAttributes.position).toBeUndefined();

    setFace(root, { mouthPucker: 0.75 });
    const morphGeo = morphSibling.geometry;
    const staticGeo = bodyMesh.geometry;
    expect(morphGeo.morphAttributes.position?.length).toBe(2);
    expect(morphGeo.morphAttributes.normal?.length).toBe(2);
    expect(morphSibling.morphTargetDictionary).toEqual({ mouthPucker: 0, mouthSmileLeft: 1 });
    expect(morphSibling.morphTargetInfluences).toEqual([0.75, 0]);

    const morphVerts = morphGeo.getAttribute("position").count;
    expect(staticGeo.index!.count / 3 + morphGeo.index!.count / 3).toBe(origTris);
    expect(morphVerts * 2).toBeLessThan(16384);
    expect(morphVerts).toBeLessThan(9000 * 0.75);

    const staticPos = staticGeo.getAttribute("position");
    const staticCurv = staticGeo.getAttribute("aSkinCurvature");
    const posKey = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) =>
      `${a.getX(i).toFixed(5)},${a.getY(i).toFixed(5)},${a.getZ(i).toFixed(5)}`;
    const staticByKey = new Map<string, number>();
    for (let i = 0; i < staticPos.count; i++) staticByKey.set(posKey(staticPos, i), i);

    const morphPos = morphGeo.getAttribute("position");
    const morphCurv = morphGeo.getAttribute("aSkinCurvature");
    let seamCount = 0;
    for (let i = 0; i < morphPos.count; i++) {
      const sIdx = staticByKey.get(posKey(morphPos, i));
      if (sIdx === undefined) continue;
      seamCount++;
      expect(morphCurv.getX(i)).toBeCloseTo(staticCurv.getX(sIdx), 6);
      for (const attr of morphGeo.morphAttributes.position!) {
        expect(Math.hypot(attr.getX(i), attr.getY(i), attr.getZ(i))).toBeLessThanOrEqual(1e-5);
      }
      for (const attr of morphGeo.morphAttributes.normal!) {
        expect(Math.hypot(attr.getX(i), attr.getY(i), attr.getZ(i))).toBeLessThanOrEqual(1e-5);
      }
    }
    expect(seamCount).toBe(100);

    expect(addGrin(root)).toBe(1);
    expect(morphSibling.morphTargetDictionary?.grin).toBe(2);

    const mask = createBalaclava(root);
    const maskBox = new THREE.Box3();
    const maskPos = mask.geometry.getAttribute("position");
    for (let i = 0; i < maskPos.count; i++) {
      maskBox.expandByPoint(new THREE.Vector3().fromBufferAttribute(maskPos, i));
    }
    expect(maskBox.max.y).toBeGreaterThan(1.65);
    expect(maskBox.min.y).toBeLessThan(1.3);

    expect(splitStaticMorphMesh(root)).toBe(0);
    expect(taperLegs(root)).toBe(bodyMesh);
    expect(() => fatten(root, 0.25)).not.toThrow();
  });

  test("optimizeCastDocument splits single-primitive morph mesh cleanly into static + __morph sibling", async () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const cols = 10;
    const rows = 10;
    const verts = cols * rows;
    const positions = new Float32Array(verts * 3);
    const normals = new Float32Array(verts * 3);
    const zeroDelta = new Float32Array(verts * 3);
    const activePosDelta = new Float32Array(verts * 3);
    const activeNormDelta = new Float32Array(verts * 3);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        positions[i * 3] = c * 0.1;
        positions[i * 3 + 1] = r * 0.1;
        normals[i * 3 + 2] = 1;
        if (r >= 8) {
          activePosDelta[i * 3 + 1] = 0.02;
          activeNormDelta[i * 3] = 0.05;
        }
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
    const skin = doc.createSkin("Armature");
    const prim = doc
      .createPrimitive()
      .setMaterial(doc.createMaterial("Human.body"))
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(positions).setBuffer(buf))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(normals).setBuffer(buf))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buf))
      .addTarget(
        doc
          .createPrimitiveTarget("zeroOnly")
          .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(zeroDelta).setBuffer(buf)),
      )
      .addTarget(
        doc
          .createPrimitiveTarget("smile")
          .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(activePosDelta).setBuffer(buf))
          .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(activeNormDelta).setBuffer(buf)),
      );
    const mesh = doc.createMesh("base.002").addPrimitive(prim);
    mesh.setExtras({ targetNames: ["zeroOnly", "smile"] });
    const node = doc
      .createNode("base.002")
      .setMesh(mesh)
      .setSkin(skin)
      .setTranslation([0, 0.5, 0])
      .setExtras({ MhObjectType: "Basemesh" });
    const scene = doc.createScene("Scene").addChild(node);

    const res = await optimizeCastDocument(doc);
    expect(res.strippedZeroMorphs).toBe(1);
    expect(res.splitMeshes).toBe(1);

    const morphNode = scene.listChildren().find((n) => n.getName() === "base.002__morph")!;
    expect(morphNode).toBeDefined();
    expect(morphNode.getSkin()).toBe(skin);
    expect(morphNode.getTranslation()).toEqual([0, 0.5, 0]);
    expect(morphNode.getExtras()).toEqual({ MhObjectType: "Basemesh" });

    const staticPrim = node.getMesh()!.listPrimitives()[0]!;
    const morphPrim = morphNode.getMesh()!.listPrimitives()[0]!;
    expect(staticPrim.listTargets().length).toBe(0);
    expect(node.getMesh()!.getExtras().targetNames).toBeUndefined();
    expect(morphPrim.listTargets().length).toBe(1);
    expect(morphNode.getMesh()!.getExtras().targetNames).toEqual(["smile"]);
    expect(morphPrim.listTargets().map((t) => t.getName())).toEqual(["smile"]);
    expect(staticPrim.getIndices()!.getCount() / 3 + morphPrim.getIndices()!.getCount() / 3).toBe(
      indices.length / 3,
    );
    expect(morphPrim.getAttribute("POSITION")!.getCount()).toBe(30);
    expect(staticPrim.getAttribute("POSITION")!.getCount()).toBe(80);
  });

  test("castPerson variants share canonical lean + split BufferGeometry identity after ensureFaceMorphs", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async (url) => {
      const { root } = url.includes("unsplit") ? buildGridRig(6, 6, 0) : buildGridRig(20, 20, 15);
      return { scene: root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      const splitUrl = "http://localhost/wave2-split-variants.glb";
      const plain = await castPerson(splitUrl, { dye: { shirt: "#00ff00" }, realism: false });
      const red = await castPerson(splitUrl, { dye: { shirt: "#ff0000" }, realism: true });
      const blue = await castPerson(splitUrl, { dye: { shirt: "#0000ff" }, realism: true });
      ensureFaceMorphs(plain);
      ensureFaceMorphs(red);
      ensureFaceMorphs(blue);
      const plainStatic = plain.getObjectByName("base.002") as THREE.SkinnedMesh;
      const redMorph = red.getObjectByName("base.002__morph") as THREE.SkinnedMesh;
      const blueMorph = blue.getObjectByName("base.002__morph") as THREE.SkinnedMesh;
      const redStatic = red.getObjectByName("base.002") as THREE.SkinnedMesh;
      const blueStatic = blue.getObjectByName("base.002") as THREE.SkinnedMesh;
      expect(redMorph.geometry).toBe(blueMorph.geometry);
      expect(redStatic.geometry).toBe(blueStatic.geometry);
      expect(blueMorph.geometry.getAttribute("aSkinCurvature")).toBeDefined();
      expect(blueStatic.geometry.getAttribute("aSkinCurvature")).toBeDefined();
      expect(plainStatic.geometry.getAttribute("aSkinCurvature")).toBeUndefined();

      const unsplitUrl = "http://localhost/wave2-unsplit-variants.glb";
      const uRed = await castPerson(unsplitUrl, { dye: { shirt: "#ff0000" }, realism: false });
      const uBlue = await castPerson(unsplitUrl, { dye: { shirt: "#0000ff" }, realism: false });
      ensureFaceMorphs(uRed);
      ensureFaceMorphs(uBlue);
      const uRedBody = uRed.getObjectByName("base.002") as THREE.SkinnedMesh;
      const uBlueBody = uBlue.getObjectByName("base.002") as THREE.SkinnedMesh;
      expect(uRedBody.geometry).toBe(uBlueBody.geometry);
      expect(uRedBody.geometry.morphAttributes.position?.length).toBe(2);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("loadPerson and castPerson mannequin loads dispose replaced textures + close bitmaps, and releasePeople/clearSharedPersonTextures clear caches", async () => {
    const tracked: { kind: string; tex: THREE.Texture; disposed: boolean; closed: boolean }[] = [];
    let fetchCount = 0;

    const makeTrackedTex = (kind: string) => {
      const entry = { kind, tex: null as unknown as THREE.Texture, disposed: false, closed: false };
      const img = { width: 16, height: 16, close: () => { entry.closed = true; } };
      const tex = new THREE.Texture(img as unknown as HTMLImageElement);
      tex.addEventListener("dispose", () => { entry.disposed = true; });
      entry.tex = tex;
      tracked.push(entry);
      return tex;
    };
    const makePart = (name: string, kind: string, opts?: { transparent?: boolean; mh?: string }) => {
      const mat = new THREE.MeshStandardMaterial({
        name,
        transparent: Boolean(opts?.transparent),
        map: makeTrackedTex(kind),
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
      if (opts?.mh) mesh.userData.MhObjectType = opts.mh;
      return mesh;
    };

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async (url) => {
      fetchCount++;
      const scene = new THREE.Group();
      if (url.includes("rocketbox")) {
        scene.add(
          makePart("m01_body", "rb_body"),
          makePart("m01_head", "rb_head"),
          makePart("m01_opacity", "rb_hair", { transparent: true }),
        );
        return { scene } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
      }
      scene.add(
        makePart("Human.body", "mh_skin", { mh: "Basemesh" }),
        makePart("Human.hair", "mh_hair", { mh: "Hair" }),
        makePart("cotton_shirt", "mh_shirt", { mh: "Clothes" }),
      );
      return { scene } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      clearSharedPersonTextures();
      releasePeople();

      await loadPerson("http://localhost/wave2-rocketbox-man.glb", { mannequin: true });
      const rbItems = tracked.filter((t) => t.kind.startsWith("rb_"));
      expect(rbItems.length).toBe(3);
      for (const item of rbItems) {
        expect(item.disposed).toBe(true);
        expect(item.closed).toBe(true);
        expect(isSharedTextureSource(item.tex.source)).toBe(false);
      }

      const mh1 = await loadPerson("http://localhost/wave2-mh-man.glb", { mannequin: true });
      const mh2 = await loadPerson("http://localhost/wave2-mh-man.glb", { mannequin: true });
      const mhReplaced = tracked.filter((t) => t.kind === "mh_skin" || t.kind === "mh_hair");
      expect(mhReplaced.length).toBe(4);
      for (const item of mhReplaced) {
        expect(item.disposed).toBe(true);
        expect(item.closed).toBe(true);
        expect(isSharedTextureSource(item.tex.source)).toBe(false);
      }
      const shirt1 = ((mh1.children[2] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      const shirt2 = ((mh2.children[2] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      expect(shirt2.source).toBe(shirt1.source);
      expect(isSharedTextureSource(shirt1.source)).toBe(true);
      expect(clearSharedPersonTextures()).toBeGreaterThan(0);
      expect(isSharedTextureSource(shirt1.source)).toBe(false);

      tracked.length = 0;
      const castManUrl = "http://localhost/wave2-rocketbox-cast-man.glb";
      const fetchesBefore = fetchCount;
      await castPerson(castManUrl, { mannequin: true });
      await castPerson(castManUrl, { mannequin: true });
      expect(fetchCount - fetchesBefore).toBe(1);
      expect(tracked.length).toBe(3);
      for (const item of tracked) {
        expect(item.disposed).toBe(true);
        expect(item.closed).toBe(true);
        expect(isSharedTextureSource(item.tex.source)).toBe(false);
      }

      releasePeople();
      await castPerson(castManUrl, { mannequin: true });
      expect(fetchCount - fetchesBefore).toBe(2);
    } finally {
      releasePeople();
      clearSharedPersonTextures();
      loadSpy.mockRestore();
    }
  });

  test("applyRealisticSkin puts raSkinPoreField and raSkinCavity mix inside if ( raPoreAa > 1e-3 )", () => {
    const skinMat = new THREE.MeshPhysicalMaterial({ name: "Human.body" });
    applyRealisticSkin(skinMat, { poreStrength: 0.28 });
    const shader = {
      vertexShader: "#include <common>\n#include <project_vertex>",
      fragmentShader:
        "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>",
      uniforms: {} as Record<string, { value: unknown }>,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    skinMat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

    const aaGuardIdx = shader.fragmentShader.indexOf("if ( raPoreAa > 1e-3 )");
    const poreCallIdx = shader.fragmentShader.lastIndexOf("raSkinPoreField(");
    const cavityMixIdx = shader.fragmentShader.indexOf("raSkinCavity = mix(");
    const perturbIdx = shader.fragmentShader.lastIndexOf("raSkinPerturbNormal(");
    expect(aaGuardIdx).toBeGreaterThan(-1);
    expect(poreCallIdx).toBeGreaterThan(aaGuardIdx);
    expect(cavityMixIdx).toBeGreaterThan(poreCallIdx);
    expect(perturbIdx).toBeGreaterThan(cavityMixIdx);
  });
});
