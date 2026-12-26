import { Document } from "@gltf-transform/core";
import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { optimizeCastDocument } from "../../../scripts/real-cast/person";
import { applyWetSkinAndRain } from "../src/actor-fx";
import { metricSkin } from "../src/fur";
import { dullScalp, mattePaintedHair } from "../src/hair";
import { castPerson, releasePeople } from "../src/perform";
import {
  capPersonTextures,
  clearSharedPersonTextures,
  dedupPersonTextures,
  disposePersonClone,
  isSharedMaterial,
  markSharedCacheAssets,
} from "../src/person";
import {
  applyFaceGloss,
  applyRealisticSkin,
  isOwnedCanvasTexture,
  markSharedTextureSource,
} from "../src/skin";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeTrackedImage(w: number, h: number) {
  let closeCount = 0;
  const img = { width: w, height: h, close() { closeCount++; } };
  return { img: img as unknown as HTMLImageElement, get closeCount() { return closeCount; } };
}

function makeWave6Rig() {
  const root = new THREE.Group();
  root.name = "Wave6Rig";
  const hips = makeBone("mixamorigHips", [0, 0.9, 0], root);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.15, 0], makeBone("mixamorigSpine", [0, 0.15, 0], hips));
  const spine2 = makeBone("mixamorigSpine2", [0, 0.15, 0], spine1);
  const head = makeBone("mixamorigHead", [0, 0.12, 0], makeBone("mixamorigNeck", [0, 0.12, 0], spine2));
  for (const [side, dir] of [["Left", 1], ["Right", -1]] as const) {
    const sh = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir, 0.08, 0], spine2);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.24 * dir, 0, 0], makeBone(`mixamorig${side}Arm`, [0.14 * dir, 0, 0], sh));
    makeBone(`mixamorig${side}Hand`, [0.22 * dir, 0, 0], fore);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips));
    makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
  }
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => { if (o instanceof THREE.Bone) bones.push(o); });
  const headIdx = bones.indexOf(head);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const geo = new THREE.SphereGeometry(0.12, 8, 6);
  geo.translate(0, 1.62, 0);
  const count = geo.getAttribute("position").count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    si[i * 4] = headIdx;
    sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));

  const mapImg = makeTrackedImage(256, 256);
  const ormImg = makeTrackedImage(256, 256);
  const mapTex = new THREE.Texture(mapImg.img);
  const ormSource = new THREE.TextureSource(ormImg.img);
  const roughTex = new THREE.Texture();
  roughTex.source = ormSource;
  const metalTex = new THREE.Texture();
  metalTex.source = ormSource;

  const headMat = new THREE.MeshPhysicalMaterial({
    name: "m01_head",
    map: mapTex,
    roughnessMap: roughTex,
    metalnessMap: metalTex,
  });
  const headMesh = new THREE.SkinnedMesh(geo, headMat);
  headMesh.name = "head";
  headMesh.userData.MhObjectType = "Basemesh";
  headMesh.bind(skel);
  root.add(headMesh);
  root.updateMatrixWorld(true);
  return { root, headMesh, headMat, mapTex, roughTex, metalTex, mapImg, ormImg, ormSource };
}

function compileUniforms(mat: THREE.Material): Record<string, { value: unknown }> {
  const shader = {
    vertexShader: "#include <common>\n#include <begin_vertex>\n#include <project_vertex>",
    fragmentShader:
      "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>\n#include <map_fragment>\n#include <aomap_fragment>",
    uniforms: {} as Record<string, { value: unknown }>,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms;
}

function installFakeOffscreenCanvas() {
  const prev = globalThis.OffscreenCanvas;
  let createdCount = 0;
  class FakeOffscreenCanvas {
    width: number;
    height: number;
    constructor(w: number, h: number) {
      createdCount++;
      this.width = w;
      this.height = h;
    }
    getContext() {
      return {
        imageSmoothingQuality: "high",
        drawImage: () => {},
        getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(255) }),
      };
    }
  }
  Object.defineProperty(globalThis, "OffscreenCanvas", {
    value: FakeOffscreenCanvas,
    configurable: true,
    writable: true,
  });
  return {
    get createdCount() { return createdCount; },
    resetCount() { createdCount = 0; },
    restore() {
      Object.defineProperty(globalThis, "OffscreenCanvas", {
        value: prev,
        configurable: true,
        writable: true,
      });
    },
  };
}

describe("Wave-6 actor fixes: capPersonTextures isolation/dedup/dispose, refcounted isolation + hook stack, metricSkin.dispose, optimizeCastDocument multi-prim split", () => {
  test("Bug 1: capPersonTextures isolates castPerson clones, deduplicates shared sources, and disposes textures before swapping source", async () => {
    const fakeCanvas = installFakeOffscreenCanvas();
    const rigs: ReturnType<typeof makeWave6Rig>[] = [];
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      const rig = makeWave6Rig();
      rigs.push(rig);
      return { scene: rig.root } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });

    try {
      releasePeople();
      clearSharedPersonTextures();
      const url = "http://localhost/wave6-cap-isolation.glb";

      const actor1 = await castPerson(url, { realism: false });
      const actor2 = await castPerson(url, { realism: false });
      const head1 = actor1.getObjectByName("head") as THREE.SkinnedMesh;
      const head2 = actor2.getObjectByName("head") as THREE.SkinnedMesh;
      const sharedMat = head2.material as THREE.MeshPhysicalMaterial;
      const origMap = sharedMat.map!;
      const origRough = sharedMat.roughnessMap!;
      const origMetal = sharedMat.metalnessMap!;
      const origOrmSource = origRough.source;
      expect(head1.material).toBe(sharedMat);
      expect(isSharedMaterial(sharedMat)).toBe(true);

      fakeCanvas.resetCount();
      capPersonTextures(actor1, 64);

      const mat1 = head1.material as THREE.MeshPhysicalMaterial;
      expect(mat1).not.toBe(sharedMat);
      expect(head2.material).toBe(sharedMat);
      expect((sharedMat.map!.image as { width: number }).width).toBe(256);
      expect((sharedMat.roughnessMap!.image as { width: number }).width).toBe(256);
      expect(sharedMat.roughnessMap!.source).toBe(origOrmSource);
      expect(sharedMat.metalnessMap!.source).toBe(origOrmSource);

      expect(mat1.map).not.toBe(origMap);
      expect(mat1.roughnessMap).not.toBe(origRough);
      expect(mat1.metalnessMap).not.toBe(origMetal);
      expect((mat1.map!.image as { width: number }).width).toBe(64);
      expect((mat1.roughnessMap!.image as { width: number }).width).toBe(64);
      expect(mat1.roughnessMap!.source).toBe(mat1.metalnessMap!.source);
      expect(mat1.roughnessMap!.source).not.toBe(origOrmSource);
      expect(fakeCanvas.createdCount).toBe(2);
      expect([isOwnedCanvasTexture(mat1.map), isOwnedCanvasTexture(mat1.roughnessMap), isOwnedCanvasTexture(mat1.metalnessMap)]).toEqual([true, true, true]);

      let mat1Disposed = false;
      let ownedMapDisposed = false;
      let origMapDisposed = false;
      mat1.addEventListener("dispose", () => { mat1Disposed = true; });
      mat1.map!.addEventListener("dispose", () => { ownedMapDisposed = true; });
      origMap.addEventListener("dispose", () => { origMapDisposed = true; });
      disposePersonClone(actor1);
      expect([mat1Disposed, ownedMapDisposed, origMapDisposed]).toEqual([true, true, false]);
      expect([rigs[0]!.mapImg.closeCount, rigs[0]!.ormImg.closeCount]).toEqual([0, 0]);
      disposePersonClone(actor2);

      const sharedSrc = new THREE.TextureSource(makeTrackedImage(256, 256).img);
      markSharedTextureSource(sharedSrc);
      const texA = new THREE.Texture();
      texA.source = sharedSrc;
      const texB = new THREE.Texture();
      texB.source = sharedSrc;
      const sourcesAtDispose: THREE.Texture["source"][] = [];
      texA.addEventListener("dispose", () => { sourcesAtDispose.push(texA.source); });
      texB.addEventListener("dispose", () => { sourcesAtDispose.push(texB.source); });

      const unsharedMesh = new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshStandardMaterial({ name: "orm_test", roughnessMap: texA, metalnessMap: texB }),
      );
      fakeCanvas.resetCount();
      capPersonTextures(unsharedMesh, 64);
      expect(fakeCanvas.createdCount).toBe(1);
      expect(texA.source).toBe(texB.source);
      expect(texA.source).not.toBe(sharedSrc);
      expect(sourcesAtDispose).toEqual([sharedSrc, sharedSrc]);

      const dedupCache = new Map<string, THREE.Texture["source"]>();
      const existingSrc = new THREE.TextureSource(makeTrackedImage(32, 32).img);
      const displacedSrc = new THREE.TextureSource(makeTrackedImage(32, 32).img);
      const d1 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "dup", map: Object.assign(new THREE.Texture(), { source: existingSrc }) }));
      const texDisplaced = new THREE.Texture();
      texDisplaced.source = displacedSrc;
      let sourceDuringDedupDispose: THREE.Texture["source"] | null = null;
      texDisplaced.addEventListener("dispose", () => { sourceDuringDedupDispose = texDisplaced.source; });
      const d2 = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "dup", map: texDisplaced }));
      dedupPersonTextures(d1, "w6-dedup", dedupCache);
      dedupPersonTextures(d2, "w6-dedup", dedupCache);
      expect(sourceDuringDedupDispose).toBe(displacedSrc);
      expect(texDisplaced.source).toBe(existingSrc);
      clearSharedPersonTextures("w6-dedup");
    } finally {
      releasePeople();
      clearSharedPersonTextures();
      loadSpy.mockRestore();
      fakeCanvas.restore();
    }
  });

  test("Bug 2: owner-refcounted material isolation + stacked shader hooks handle all stacking orders without UAF, leaks, or base SSS stripping", async () => {
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: makeWave6Rig().root,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);

    try {
      releasePeople();
      const url = "http://localhost/wave6-stacking.glb";
      const actor1 = await castPerson(url);
      const actor2 = await castPerson(url);
      const head1 = actor1.getObjectByName("head") as THREE.SkinnedMesh;
      const head2 = actor2.getObjectByName("head") as THREE.SkinnedMesh;
      const origMat = head2.material as THREE.MeshPhysicalMaterial;
      expect(head1.material).toBe(origMat);
      expect(origMat.customProgramCacheKey()).toBe("ra-skin-v1");
      expect(compileUniforms(origMat).uSkinFlush?.value).toBe(0);

      const rainA = applyWetSkinAndRain(actor1, { wetness: 0.7 });
      const clonedA = head1.material as THREE.MeshPhysicalMaterial;
      expect(clonedA).not.toBe(origMat);
      const skinA = applyRealisticSkin(actor1, { flush: 0.8 });
      expect(head1.material).toBe(clonedA);
      let disposedA = false;
      clonedA.addEventListener("dispose", () => { disposedA = true; });

      rainA.dispose();
      expect(disposedA).toBe(false);
      expect(head1.material).toBe(clonedA);
      expect(clonedA.customProgramCacheKey()).toBe("ra-skin-v1");
      expect(compileUniforms(clonedA).uSkinFlush?.value).toBeCloseTo(0.8, 5);
      skinA.setFlush(0.35);
      expect(compileUniforms(clonedA).uSkinFlush?.value).toBeCloseTo(0.35, 5);
      expect(compileUniforms(origMat).uSkinFlush?.value).toBe(0);

      skinA.dispose();
      expect(disposedA).toBe(true);
      expect(head1.material).toBe(origMat);

      const skinB = applyRealisticSkin(actor1, { flush: 0.9 });
      const clonedB = head1.material as THREE.MeshPhysicalMaterial;
      const rainB = applyWetSkinAndRain(actor1, { wetness: 0.65 });
      expect(head1.material).toBe(clonedB);
      let disposedB = false;
      clonedB.addEventListener("dispose", () => { disposedB = true; });

      skinB.dispose();
      expect(disposedB).toBe(false);
      expect(head1.material).toBe(clonedB);
      expect(clonedB.customProgramCacheKey()).toBe("ra-skin-v1|ra-wet-rain-v1");
      const uB = compileUniforms(clonedB);
      expect(uB.uSkinFlush?.value).toBe(0);
      expect(uB.uRainWetness?.value).toBeCloseTo(0.65, 5);

      rainB.dispose();
      expect(disposedB).toBe(true);
      expect(head1.material).toBe(origMat);
      expect(origMat.customProgramCacheKey()).toBe("ra-skin-v1");

      const scalp = dullScalp(actor1);
      const clonedScalp = head1.material as THREE.MeshPhysicalMaterial;
      const matte = mattePaintedHair(actor1);
      const skinS = applyRealisticSkin(actor1, { flush: 0.5 });
      let disposedScalp = false;
      clonedScalp.addEventListener("dispose", () => { disposedScalp = true; });
      scalp.dispose();
      expect([disposedScalp, head1.material === clonedScalp]).toEqual([false, true]);
      matte.dispose();
      expect([disposedScalp, head1.material === clonedScalp]).toEqual([false, true]);
      expect(compileUniforms(clonedScalp).uSkinFlush?.value).toBeCloseTo(0.5, 5);
      skinS.dispose();
      expect([disposedScalp, head1.material === origMat]).toEqual([true, true]);

      const origRoughBeforeGloss = origMat.roughnessMap;
      const skinC = applyRealisticSkin(actor1, { flush: 0.75 });
      const clonedC = head1.material as THREE.MeshPhysicalMaterial;
      const gloss = applyFaceGloss(actor1);
      expect(clonedC.roughnessMap).toBe(gloss.map);
      expect(origMat.roughnessMap).toBe(origRoughBeforeGloss);
      let disposedC = false;
      clonedC.addEventListener("dispose", () => { disposedC = true; });

      skinC.dispose();
      expect(disposedC).toBe(false);
      expect(head1.material).toBe(clonedC);
      expect(clonedC.roughnessMap).toBe(gloss.map);
      expect(clonedC.customProgramCacheKey()).toBe("ra-skin-v1");
      expect(compileUniforms(clonedC).uSkinFlush?.value).toBe(0);

      disposePersonClone(actor1);
      expect(disposedC).toBe(true);
      disposePersonClone(actor2);
    } finally {
      releasePeople();
      loadSpy.mockRestore();
    }
  });

  test("Bug 3: metricSkin().dispose() disposes skeleton and frees owned geometry while preserving shared source VBOs", () => {
    const rig = makeWave6Rig();
    const srcGeo = rig.headMesh.geometry;
    const srcUv = srcGeo.getAttribute("uv");
    const srcSkinIndex = srcGeo.getAttribute("skinIndex");
    const srcSkinWeight = srcGeo.getAttribute("skinWeight");
    const srcIndex = srcGeo.getIndex();

    const metric = metricSkin(rig.headMesh, rig.root);
    const metricGeo = metric.skin.geometry;
    expect(metricGeo.getAttribute("uv")).toBe(srcUv);
    expect(metricGeo.getAttribute("skinIndex")).toBe(srcSkinIndex);
    expect(metricGeo.getAttribute("skinWeight")).toBe(srcSkinWeight);
    expect(metricGeo.getIndex()).toBe(srcIndex);

    const skelDisposeSpy = spyOn(metric.skin.skeleton, "dispose");
    let disposedAttrs: string[] = [];
    let indexAtDispose: THREE.BufferAttribute | null = srcIndex;
    let geoDisposeCount = 0;
    metricGeo.addEventListener("dispose", () => {
      geoDisposeCount++;
      disposedAttrs = Object.keys(metricGeo.attributes).sort();
      indexAtDispose = metricGeo.getIndex();
    });

    metric.dispose();
    metric.dispose();

    expect(skelDisposeSpy).toHaveBeenCalledTimes(1);
    expect(geoDisposeCount).toBe(1);
    expect(disposedAttrs).toEqual(["normal", "position"]);
    expect(indexAtDispose).toBeNull();
    expect(srcGeo.getAttribute("uv")).toBe(srcUv);
    expect(srcGeo.getAttribute("skinIndex")).toBe(srcSkinIndex);
    expect(srcGeo.getAttribute("skinWeight")).toBe(srcSkinWeight);
    expect(srcGeo.getIndex()).toBe(srcIndex);
  });

  test("Bug 4: optimizeCastDocument preserves node extras and remaps/clears node weights on multi-primitive morph split", async () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const scene = doc.createScene("Root");
    const joint = doc.createNode("Joint0");
    scene.addChild(joint);
    const skin = doc.createSkin("RigSkin").addJoint(joint);

    const makePrim = (matName: string, deltas: [number, number, number][]) => {
      const mat = doc.createMaterial(matName);
      const pos = doc.createAccessor().setBuffer(buf).setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
      const prim = doc.createPrimitive().setMaterial(mat).setAttribute("POSITION", pos);
      for (const d of deltas) {
        const tPos = doc.createAccessor().setBuffer(buf).setType("VEC3").setArray(new Float32Array([...d, 0, 0, 0, 0, 0, 0]));
        prim.addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", tPos));
      }
      return prim;
    };

    const multiMesh = doc.createMesh("BodyMulti");
    multiMesh.setExtras({ targetNames: ["smile", "blink", "brow"] });
    multiMesh.setWeights([0.1, 0.2, 0.3]);
    multiMesh.addPrimitive(makePrim("skin_prim", [[0.01, 0, 0], [0, 0, 0], [0, 0.02, 0]]));
    multiMesh.addPrimitive(makePrim("eye_prim", [[0, 0, 0], [0, 0.01, 0], [0, 0, 0]]));
    multiMesh.addPrimitive(makePrim("cloth_prim", [[0, 0, 0], [0, 0, 0], [0, 0, 0]]));

    const parentNode = doc
      .createNode("CharacterNode")
      .setMesh(multiMesh)
      .setSkin(skin)
      .setWeights([0.25, 0.5, 0.75])
      .setExtras({ MhObjectType: "Basemesh", layer: 2 });
    scene.addChild(parentNode);

    const singleMesh = doc.createMesh("SingleMesh");
    singleMesh.setExtras({ targetNames: ["m0", "mZero", "m2"] });
    singleMesh.addPrimitive(makePrim("single_mat", [[0.02, 0, 0], [0, 0, 0], [0, 0.03, 0]]));
    const singleNode = doc.createNode("SingleNode").setMesh(singleMesh).setWeights([0.15, 0.4, 0.85]);
    scene.addChild(singleNode);

    await optimizeCastDocument(doc);

    expect(parentNode.getMesh()).toBeNull();
    expect(parentNode.getSkin()).toBeNull();
    expect(parentNode.getWeights()).toEqual([]);

    const byName = new Map(parentNode.listChildren().map((n) => [n.getName(), n]));
    expect(byName.size).toBe(3);

    const skinChild = byName.get("skin_prim")!;
    const eyeChild = byName.get("eye_prim")!;
    const clothChild = byName.get("cloth_prim")!;

    expect(skinChild.getExtras()).toEqual({ MhObjectType: "Basemesh", layer: 2 });
    expect(eyeChild.getExtras()).toEqual({ MhObjectType: "Basemesh", layer: 2 });
    expect(clothChild.getExtras()).toEqual({ MhObjectType: "Basemesh", layer: 2 });
    expect([skinChild.getSkin(), eyeChild.getSkin(), clothChild.getSkin()]).toEqual([skin, skin, skin]);
    expect(skinChild.getWeights()).toEqual([0.25, 0.75]);
    expect(eyeChild.getWeights()).toEqual([0.5]);
    expect(clothChild.getWeights()).toEqual([]);
    expect(singleNode.getWeights()).toEqual([0.15, 0.85]);
  });

  test("Bug 2b: two meshes sharing one cached material never cross-contaminate or leak in either traversal order", () => {
    for (const order of ["headFirst", "shirtFirst"] as const) {
      const sharedMat = new THREE.MeshPhysicalMaterial({ name: "atlas_shared" });
      const head = new THREE.Mesh(new THREE.BoxGeometry(), sharedMat);
      head.name = "head";
      head.userData.MhObjectType = "Basemesh";
      const shirt = new THREE.Mesh(new THREE.BoxGeometry(), sharedMat);
      shirt.name = "shirt";
      shirt.userData.MhObjectType = "Clothes";
      const root = new THREE.Group();
      if (order === "headFirst") root.add(head, shirt);
      else root.add(shirt, head);
      markSharedCacheAssets(root);

      const skin = applyRealisticSkin(root, { flush: 0.6 });
      const clonedHead = head.material as THREE.MeshPhysicalMaterial;
      expect(clonedHead).not.toBe(sharedMat);
      expect(shirt.material).toBe(sharedMat);

      const rain = applyWetSkinAndRain(root, { wetness: 0.7 });
      const clonedShirt = shirt.material as THREE.MeshPhysicalMaterial;
      expect(head.material).toBe(clonedHead);
      expect(clonedShirt).not.toBe(sharedMat);
      expect(clonedShirt).not.toBe(clonedHead);
      expect(clonedShirt.customProgramCacheKey()).toBe("ra-wet-rain-v1");
      expect(clonedHead.customProgramCacheKey()).toBe("ra-skin-v1|ra-wet-rain-v1");

      let headDisposed = false;
      let shirtDisposed = false;
      clonedHead.addEventListener("dispose", () => { headDisposed = true; });
      clonedShirt.addEventListener("dispose", () => { shirtDisposed = true; });

      rain.dispose();
      expect([shirtDisposed, shirt.material === sharedMat]).toEqual([true, true]);
      expect([headDisposed, head.material === clonedHead, clonedHead.customProgramCacheKey()]).toEqual([false, true, "ra-skin-v1"]);

      skin.dispose();
      expect([headDisposed, head.material === sharedMat]).toEqual([true, true]);
    }
  });
});
